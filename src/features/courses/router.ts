import { Router } from "express";
import { ErrorHandler } from "../../error-handler";
import { AdminMiddleware } from "../Middleware/adminMiddleware";
import { AuthMiddleware } from "../Middleware/authMiddleware";
import {
  listCourses,
  getCourseWithLessons,
  createCourse,
  updateCourse,
  deleteCourse,
} from "./controller";
import {
  listLessons,
  getLesson,
  createLesson,
  updateLesson,
  deleteLesson,
  reorderLessons,
} from "./lessonController";

const router = Router();

// GET /api/admin/courses - list courses (ADMIN: all, TRAINER: assigned only)
router.get("/", [AuthMiddleware], ErrorHandler(listCourses));

// Lesson routes (must come before /:id to avoid route conflict)
// GET /api/admin/courses/:courseId/lessons - list lessons for a course
router.get("/:courseId/lessons", [AuthMiddleware], ErrorHandler(listLessons));
// GET /api/admin/courses/:courseId/lessons/:id - get single lesson
router.get("/:courseId/lessons/:id", [AuthMiddleware], ErrorHandler(getLesson));
// POST /api/admin/courses/:courseId/lessons - create lesson (admin only)
router.post("/:courseId/lessons", [AuthMiddleware, AdminMiddleware], ErrorHandler(createLesson));
// PUT /api/admin/courses/:courseId/lessons/:id - update lesson (admin only)
router.put("/:courseId/lessons/:id", [AuthMiddleware, AdminMiddleware], ErrorHandler(updateLesson));
// DELETE /api/admin/courses/:courseId/lessons/:id - delete lesson (admin only)
router.delete("/:courseId/lessons/:id", [AuthMiddleware, AdminMiddleware], ErrorHandler(deleteLesson));
// PUT /api/admin/courses/:courseId/lessons/reorder - reorder lessons (admin only)
router.put("/:courseId/lessons/reorder", [AuthMiddleware, AdminMiddleware], ErrorHandler(reorderLessons));

// GET /api/admin/courses/:id - get course with lessons (ADMIN: all, TRAINER: assigned only)
router.get("/:id", [AuthMiddleware], ErrorHandler(getCourseWithLessons));
// POST /api/admin/courses - create course (admin only)
router.post("/", [AuthMiddleware, AdminMiddleware], ErrorHandler(createCourse));
// PUT /api/admin/courses/:id - update course (admin only)
router.put("/:id", [AuthMiddleware, AdminMiddleware], ErrorHandler(updateCourse));
// DELETE /api/admin/courses/:id - delete course (admin only)
router.delete("/:id", [AuthMiddleware, AdminMiddleware], ErrorHandler(deleteCourse));

export default router;
