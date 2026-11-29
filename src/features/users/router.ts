import { Router } from "express";
import { ErrorHandler } from "../../error-handler";
import { AdminMiddleware } from "../Middleware/adminMiddleware";
import { AuthMiddleware } from "../Middleware/authMiddleware";
import { listUsers, createUser, updateUser, deleteUser } from "./controller";

const router = Router();

// GET /api/admin/users - list users for admin
router.get("/", [AuthMiddleware, AdminMiddleware], ErrorHandler(listUsers));
// POST /api/admin/users - create user (admin only)
router.post("/", [AuthMiddleware, AdminMiddleware], ErrorHandler(createUser));
// PUT /api/admin/users/:id - update user (admin only)
router.put("/:id", [AuthMiddleware, AdminMiddleware], ErrorHandler(updateUser));
// DELETE /api/admin/users/:id - delete user (admin only)
router.delete("/:id", [AuthMiddleware, AdminMiddleware], ErrorHandler(deleteUser));

export default router;
