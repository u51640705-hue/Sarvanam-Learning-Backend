import { Router } from "express";
import { ErrorHandler } from "../../error-handler";
import { AuthMiddleware } from "../Middleware/authMiddleware";
import { AdminMiddleware } from "../Middleware/adminMiddleware";
import { TrainerGuard } from "../Middleware/trainerGuard";
import {
  listTrainingVideos,
  getTrainingVideo,
  createTrainingVideo,
  updateTrainingVideo,
  deleteTrainingVideo,
  togglePublish,
  getVideosByCourse,
  getCompletedVideos,
  uploadVideoToCloudinary,
  uploadThumbnailToCloudinary,
  uploadMiddleware,
} from "./controller";

const router = Router();

router.use(AuthMiddleware);

// Read endpoints (LEARNER sees only published + released videos)
router.get("/", ErrorHandler(listTrainingVideos));
router.get("/course/:courseId", ErrorHandler(getVideosByCourse));
router.get("/completed", ErrorHandler(getCompletedVideos));
router.get("/:id", ErrorHandler(getTrainingVideo));

// Write/publish/upload endpoints (ADMIN + TRAINER only; LEARNER blocked)
router.post("/", TrainerGuard, ErrorHandler(createTrainingVideo));
router.put("/:id", TrainerGuard, ErrorHandler(updateTrainingVideo));
router.delete("/:id", TrainerGuard, ErrorHandler(deleteTrainingVideo));
router.put("/:id/publish", TrainerGuard, ErrorHandler(togglePublish));

// Cloudinary upload endpoints (ADMIN + TRAINER only)
router.post("/upload/video", TrainerGuard, uploadMiddleware.single("video"), ErrorHandler(uploadVideoToCloudinary));
router.post("/upload/thumbnail", TrainerGuard, uploadMiddleware.single("thumbnail"), ErrorHandler(uploadThumbnailToCloudinary));

export default router;