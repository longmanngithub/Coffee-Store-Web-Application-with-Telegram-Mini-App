package coffee.rbac

import rego.v1

# Data injected at startup from @coffee/shared (kept separate from package coffee.rbac namespace):
# data.rbac_catalog.all_permissions: list of all Domain1Permission keys
# data.rbac_catalog.merchant_permissions: list of merchant-scoped permission keys
# data.rbac_catalog.implications: map<permissionKey, permissionKey[]>
# data.rbac_catalog.admin_tier_permissions: list of permission keys that grant legacy admin tier

valid_permission_set := {p | some p in object.get(data.rbac_catalog, "all_permissions", [])}

merchant_permission_set := {p | some p in object.get(data.rbac_catalog, "merchant_permissions", [])}

admin_tier_set := {p | some p in object.get(data.rbac_catalog, "admin_tier_permissions", [])}

implication_graph := object.get(data.rbac_catalog, "implications", {})

has_active_membership if {
	input.membership != null
	object.get(input.membership, "isActive", false) == true
}

membership_role_key := object.get(input.membership, "roleKey", "") if {
	input.membership != null
} else := ""

granted_permissions_input := object.get(input.membership, "grantedPermissions", []) if {
	input.membership != null
} else := []

direct_permissions contains p if {
	some p in granted_permissions_input
	p in valid_permission_set
}

hop1_permissions contains child if {
	some parent in direct_permissions
	some child in object.get(implication_graph, parent, [])
	child in valid_permission_set
}

hop2_permissions contains grandchild if {
	some parent in hop1_permissions
	some grandchild in object.get(implication_graph, parent, [])
	grandchild in valid_permission_set
}

hop3_permissions contains leaf if {
	some parent in hop2_permissions
	some leaf in object.get(implication_graph, parent, [])
	leaf in valid_permission_set
}

reachable_permissions := (direct_permissions | hop1_permissions) | (hop2_permissions | hop3_permissions)

raw_effective_permissions := merchant_permission_set if {
	membership_role_key == "merchant_owner"
} else := {p |
	some p in reachable_permissions
	p in valid_permission_set
}

strip_platform_flag := object.get(input, "stripPlatform", false)

effective_permissions contains p if {
	some p in raw_effective_permissions
	not strip_platform_flag
}

effective_permissions contains p if {
	some p in raw_effective_permissions
	strip_platform_flag == true
	not startswith(p, "platform.")
}

legacy_staff_role := "admin" if {
	membership_role_key in {"merchant_owner", "branch_manager"}
} else := "admin" if {
	some p in effective_permissions
	p in admin_tier_set
} else := "staff"

check_branch_flag := object.get(input, "checkBranch", false)

branch_scope_mode := object.get(input.membership, "branchScopeMode", "all_branches") if {
	input.membership != null
} else := "selected_branches"

allowed_branch_ids := object.get(input.membership, "allowedBranchIds", []) if {
	input.membership != null
} else := []

branch_allowed if {
	not check_branch_flag
} else if {
	has_active_membership
	branch_scope_mode == "all_branches"
} else if {
	has_active_membership
	input.branchId != null
	input.branchId != ""
	input.branchId in allowed_branch_ids
} else := false

required_permissions := object.get(input, "requiredPermissions", [])

has_required_permission if {
	count(required_permissions) == 0
} else if {
	some req in required_permissions
	req in effective_permissions
}

merchant_status := object.get(input.merchant, "status", "active") if {
	input.merchant != null
} else := "active"

allow_approved_merchant := object.get(input.merchant, "allowApprovedMerchant", false) if {
	input.merchant != null
} else := false

merchant_deny_code := "MERCHANT_SUSPENDED" if {
	input.merchant != null
	merchant_status in {"suspended", "rejected"}
} else := "MERCHANT_NOT_ACTIVE" if {
	input.merchant != null
	merchant_status == "pending_review"
	not allow_approved_merchant
} else := "MERCHANT_MEMBERSHIP_REQUIRED" if {
	not has_active_membership
} else := "PERMISSION_DENIED" if {
	not has_required_permission
} else := "BRANCH_ACCESS_DENIED" if {
	check_branch_flag == true
	not branch_allowed
} else := null

# Entrypoint: coffee/rbac/decision
decision := {
	"allow": merchant_deny_code == null,
	"denyCode": merchant_deny_code,
	"effectivePermissions": sort([p | some p in effective_permissions]),
	"legacyStaffRole": legacy_staff_role,
	"branchAllowed": branch_allowed,
}

# Entrypoint: coffee/rbac/platform_decision
platform_permissions contains p if {
	input.platformRole == "platform_super_admin"
	some p in [
		"platform.merchants.review",
		"platform.merchants.manage",
		"platform.plans.manage",
		"platform.audit.read",
	]
}

platform_permissions contains p if {
	input.platformRole == "platform_support"
	some p in [
		"platform.merchants.review",
		"platform.audit.read",
	]
}

required_platform_permission := object.get(input, "requiredPermission", "")

platform_deny_code := "PLATFORM_OPERATOR_REQUIRED" if {
	input.platformRole == null
} else := "PLATFORM_OPERATOR_REQUIRED" if {
	input.platformRole == ""
} else := "PLATFORM_OPERATOR_REQUIRED" if {
	not input.platformRole in {"platform_super_admin", "platform_support"}
} else := "PLATFORM_PERMISSION_DENIED" if {
	required_platform_permission != ""
	not required_platform_permission in platform_permissions
} else := null

platform_decision := {
	"allow": platform_deny_code == null,
	"denyCode": platform_deny_code,
	"effectivePermissions": sort([p | some p in platform_permissions]),
}

# Entrypoint: coffee/rbac/role_mutation_decision
is_system_role := object.get(input, "isSystem", false)

permissions_changed := object.get(input, "permissionsChanged", false)

effective_perm_count := object.get(input, "effectivePermissionCount", 0)

active_member_count := object.get(input, "activeMemberCount", 0)

is_self_target := object.get(input, "isSelfTarget", false)

role_changed := object.get(input, "roleChanged", false)

target_role_key := object.get(input, "targetRoleKey", "")

is_last_active_owner := object.get(input, "isLastActiveOwner", false)

role_mutation_deny_code := "SYSTEM_ROLE_IMMUTABLE" if {
	input.operation == "update"
	is_system_role == true
	permissions_changed == true
} else := "SYSTEM_ROLE_IMMUTABLE" if {
	input.operation == "delete"
	is_system_role == true
} else := "INVALID_PERMISSIONS" if {
	input.operation == "create"
	effective_perm_count <= 0
} else := "INVALID_PERMISSIONS" if {
	input.operation == "update"
	not is_system_role
	permissions_changed == true
	effective_perm_count <= 0
} else := "ROLE_HAS_MEMBERS" if {
	input.operation == "delete"
	active_member_count > 0
} else := "CANNOT_SELF_DEMOTE_OR_DISABLE" if {
	input.operation == "assign_member"
	is_self_target == true
	role_changed == true
	target_role_key != "merchant_owner"
} else := "CANNOT_SELF_DEMOTE_OR_DISABLE" if {
	input.operation == "remove_member"
	is_self_target == true
} else := "LAST_OWNER_REQUIRED" if {
	input.operation == "remove_member"
	target_role_key == "merchant_owner"
	is_last_active_owner == true
} else := null

role_mutation_decision := {
	"allow": role_mutation_deny_code == null,
	"denyCode": role_mutation_deny_code,
}
