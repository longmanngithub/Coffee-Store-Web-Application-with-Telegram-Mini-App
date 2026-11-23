-- Allow removing a member from a role without deactivating their merchant staff account.
ALTER TABLE "merchant_memberships" ALTER COLUMN "role_id" DROP NOT NULL;
