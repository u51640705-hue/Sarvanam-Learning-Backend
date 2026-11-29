require("dotenv").config({ path: ".env" });
const { PrismaClient } = require("@prisma/client");
const { hashSync } = require("bcryptjs");

const prisma = new PrismaClient();

async function main() {
  const username = process.env.SEED_ADMIN_USERNAME;
  const password = process.env.SEED_ADMIN_PASSWORD;
  const role = process.env.SEED_ADMIN_ROLE;

  if (!username || !password || !role) {
    console.error("Missing SEED_ADMIN_USERNAME, SEED_ADMIN_PASSWORD, or SEED_ADMIN_ROLE in .env");
    process.exit(1);
  }

  const existing = await prisma.user.findFirst({ where: { username } });
  if (existing) {
    console.log(`User "${username}" already exists. Skipping seed.`);
    await prisma.$disconnect();
    return;
  }

  const user = await prisma.user.create({
    data: {
      username,
      name: "Admin",
      email: "admin@sarvanam.com",
      password: hashSync(password, 10),
      role,
      status: "ACTIVE",
    },
    select: {
      id: true,
      username: true,
      name: true,
      email: true,
      role: true,
      status: true,
    },
  });

  console.log("Admin user seeded:", {
    id: user.id,
    username: user.username,
    name: user.name,
    email: user.email,
    role: user.role,
    status: user.status,
  });

  await prisma.$disconnect();
}

main().catch((err) => {
  console.error("Seed failed:", err.message);
  process.exit(1);
});
