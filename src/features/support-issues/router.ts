import { Router } from "express";
import { ErrorHandler } from "../../error-handler";
import { AuthMiddleware } from "../Middleware/authMiddleware";
import { TrainerGuard } from "../Middleware/trainerGuard";
import {
  createSupportIssue,
  createSupportIssuesBatch,
  listSupportIssues,
  getSupportIssue,
  updateSupportIssue,
  deleteSupportIssue,
} from "./controller";

const router = Router();

router.use(AuthMiddleware);

// All Support Issue Management endpoints require ADMIN or TRAINER.
// LEARNER (and unknown roles) receive 403 Forbidden from TrainerGuard.
router.get("/", TrainerGuard, ErrorHandler(listSupportIssues));
router.get("/:id", TrainerGuard, ErrorHandler(getSupportIssue));

// Write endpoints (ADMIN + TRAINER only; LEARNER blocked by TrainerGuard)
router.post("/", TrainerGuard, ErrorHandler(createSupportIssue));
router.post("/batch", TrainerGuard, ErrorHandler(createSupportIssuesBatch));
router.put("/:id", TrainerGuard, ErrorHandler(updateSupportIssue));
router.delete("/:id", TrainerGuard, ErrorHandler(deleteSupportIssue));

export default router;
