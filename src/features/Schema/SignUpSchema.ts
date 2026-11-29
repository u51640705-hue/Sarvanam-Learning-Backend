import { z } from "zod";

export const SignUpSchema = z.object({
  username: z.string().min(3).max(20),
  name: z.string().min(3).max(50),
  email: z.string().email("Invalid email"),
  password: z.string().min(6, "Password must be at least 6 characters"),
  role: z.enum(["ADMIN", "TRAINER", "LEARNER"]).default("LEARNER"),
  status: z.enum(["ACTIVE", "INACTIVE"]).default("ACTIVE"),
});
