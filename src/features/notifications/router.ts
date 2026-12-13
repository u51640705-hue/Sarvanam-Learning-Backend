import { Router } from "express";
import { ErrorHandler } from "../../error-handler";
import { AuthMiddleware } from "../Middleware/authMiddleware";
import {
  listNotifications,
  unreadCount,
  markRead,
} from "./controller";

const router = Router();
router.use(AuthMiddleware);

router.get("/", ErrorHandler(listNotifications));
router.get("/unread-count", ErrorHandler(unreadCount));
router.put("/:id/read", ErrorHandler(markRead));

export default router;
