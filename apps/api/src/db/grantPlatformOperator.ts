import { eq } from 'drizzle-orm';
import { parseEnv } from '../config/env.js';
import { createDb } from './client.js';
import { authUsers } from './schema.js';
import { auditLogs, platformRoleAssignments } from './platformTenancySchema.js';

const email = process.argv[2]?.trim().toLowerCase();
const role = process.argv[3]?.trim() || 'platform_super_admin';

if (!email || !['platform_super_admin', 'platform_support'].includes(role)) {
  console.error('Usage: pnpm --filter @coffee/api platform:grant-operator <email> [platform_super_admin|platform_support]');
  process.exit(1);
}

const env = parseEnv(process.env);
const { db, pool } = createDb(env.DATABASE_URL);

async function main() {
  const [user] = await db
    .select({ id: authUsers.id, email: authUsers.email })
    .from(authUsers)
    .where(eq(authUsers.email, email!))
    .limit(1);

  if (!user) {
    throw new Error(`No auth_users account found for ${email}. Create the account before granting platform access.`);
  }

  await db
    .insert(platformRoleAssignments)
    .values({
      authUserId: user.id,
      role,
      isActive: true
    })
    .onConflictDoUpdate({
      target: [platformRoleAssignments.authUserId, platformRoleAssignments.role],
      set: { isActive: true, updatedAt: new Date() }
    });

  await db.insert(auditLogs).values({
    actorUserId: user.id,
    actorType: 'system',
    action: 'platform.operator.granted',
    targetType: 'platform_role_assignment',
    targetId: user.id,
    metadataJson: { email: user.email, role }
  });

  console.log(`Granted ${role} to ${user.email} (${user.id}).`);
}

main()
  .catch((err) => {
    console.error('Failed to grant platform operator:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
