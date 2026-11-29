import { Request, Response } from "express";
import prisma from "../../prisma-client";
import { NotFoundException } from "../Exception/notfound-exception";
import { BadRequest } from "../Exception/bad-request";
import { ForbiddenException } from "../Exception/forbidden";
import { ErrorCodes } from "../Exception/root";

export const listLessons = async (req: Request, res: Response) => {
  try {
    const user = req.user as any;
    const { courseId } = req.params;

    if (!courseId) {
      throw new BadRequest("courseId is required", ErrorCodes.BAD_REQUEST);
    }

    // Validate course exists
    const course = await prisma.course.findUnique({ where: { id: courseId as string } });
    if (!course) {
      throw new NotFoundException("Course not found", ErrorCodes.USER_NOT_FOUND);
    }

    // LEARNER can only access lessons of active courses
    if (user.role === "LEARNER" && course.status !== "ACTIVE") {
      throw new NotFoundException("Course not found", ErrorCodes.USER_NOT_FOUND);
    }

    const lessons = await prisma.lesson.findMany({
      where: {
        courseId: courseId as string,
        status: "ACTIVE",
      },
      orderBy: { displayOrder: "asc" },
      select: {
        id: true,
        courseId: true,
        title: true,
        description: true,
        displayOrder: true,
        status: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    res.json(lessons);
  } catch (err) {
    if (err instanceof BadRequest || err instanceof NotFoundException || err instanceof ForbiddenException) throw err;
    throw new NotFoundException("Error fetching lessons", ErrorCodes.USER_NOT_FOUND);
  }
};

export const getLesson = async (req: Request, res: Response) => {
  try {
    const user = req.user as any;
    const { id } = req.params;

    const lesson = await prisma.lesson.findUnique({
      where: { id },
      include: { course: true },
    });

    if (!lesson) {
      throw new NotFoundException("Lesson not found", ErrorCodes.USER_NOT_FOUND);
    }

    // LEARNER can only access active lessons of active courses
    if (user.role === "LEARNER" && (lesson.status !== "ACTIVE" || lesson.course.status !== "ACTIVE")) {
      throw new NotFoundException("Lesson not found", ErrorCodes.USER_NOT_FOUND);
    }

    res.json(lesson);
  } catch (err) {
    if (err instanceof NotFoundException || err instanceof ForbiddenException) throw err;
    throw new NotFoundException("Error fetching lesson", ErrorCodes.USER_NOT_FOUND);
  }
};

export const createLesson = async (req: Request, res: Response) => {
  try {
    const { courseId, title, description, displayOrder } = req.body;
    const user = req.user as any;

    if (!courseId || !title) {
      throw new BadRequest("courseId and title are required", ErrorCodes.BAD_REQUEST);
    }

    // Only ADMIN can create lessons
    if (user.role !== "ADMIN") {
      throw new ForbiddenException("Only admins can create lessons", ErrorCodes.FORBIDDEN);
    }

    // Validate course exists
    const course = await prisma.course.findUnique({ where: { id: courseId } });
    if (!course) {
      throw new BadRequest("Course not found", ErrorCodes.USER_NOT_FOUND);
    }

    // Get max displayOrder for this course
    const lastLesson = await prisma.lesson.findFirst({
      where: { courseId },
      orderBy: { displayOrder: "desc" },
      select: { displayOrder: true },
    });

    const lesson = await prisma.lesson.create({
      data: {
        courseId,
        title,
        description: description || "",
        displayOrder: displayOrder !== undefined ? displayOrder : (lastLesson?.displayOrder ?? 0) + 1,
      },
      select: {
        id: true,
        courseId: true,
        title: true,
        description: true,
        displayOrder: true,
        status: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    res.status(201).json({ message: "Lesson created", lesson });
  } catch (err) {
    if (err instanceof BadRequest || err instanceof NotFoundException || err instanceof ForbiddenException) throw err;
    throw new NotFoundException("Error creating lesson", ErrorCodes.USER_NOT_FOUND);
  }
};

export const updateLesson = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { title, description, displayOrder, status } = req.body;
    const user = req.user as any;

    // Only ADMIN can update lessons
    if (user.role !== "ADMIN") {
      throw new ForbiddenException("Only admins can update lessons", ErrorCodes.FORBIDDEN);
    }

    const lesson = await prisma.lesson.findUnique({
      where: { id },
      include: { course: true },
    });

    if (!lesson) {
      throw new NotFoundException("Lesson not found", ErrorCodes.USER_NOT_FOUND);
    }

    const updated = await prisma.lesson.update({
      where: { id },
      data: {
        ...(title !== undefined && { title }),
        ...(description !== undefined && { description }),
        ...(displayOrder !== undefined && { displayOrder }),
        ...(status !== undefined && { status }),
      },
      select: {
        id: true,
        courseId: true,
        title: true,
        description: true,
        displayOrder: true,
        status: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    res.json({ message: "Lesson updated", lesson: updated });
  } catch (err) {
    if (err instanceof NotFoundException || err instanceof ForbiddenException) throw err;
    throw new NotFoundException("Error updating lesson", ErrorCodes.USER_NOT_FOUND);
  }
};

export const deleteLesson = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const user = req.user as any;

    // Only ADMIN can delete lessons
    if (user.role !== "ADMIN") {
      throw new ForbiddenException("Only admins can delete lessons", ErrorCodes.FORBIDDEN);
    }

    const lesson = await prisma.lesson.findUnique({ where: { id } });
    if (!lesson) {
      throw new NotFoundException("Lesson not found", ErrorCodes.USER_NOT_FOUND);
    }

    // Check if lesson has videos
    const videoCount = await prisma.trainingVideo.count({ where: { lessonId: id } });
    if (videoCount > 0) {
      throw new BadRequest("Cannot delete lesson with associated videos. Reassign or delete videos first.", ErrorCodes.BAD_REQUEST);
    }

    await prisma.lesson.delete({ where: { id } });
    res.json({ message: "Lesson deleted" });
  } catch (err) {
    if (err instanceof NotFoundException || err instanceof ForbiddenException || err instanceof BadRequest) throw err;
    throw new NotFoundException("Error deleting lesson", ErrorCodes.USER_NOT_FOUND);
  }
};

export const reorderLessons = async (req: Request, res: Response) => {
  try {
    const { courseId, lessons } = req.body; // lessons: [{ id, displayOrder }, ...]
    const user = req.user as any;

    if (!courseId || !Array.isArray(lessons)) {
      throw new BadRequest("courseId and lessons array required", ErrorCodes.BAD_REQUEST);
    }

    // Only ADMIN can reorder lessons
    if (user.role !== "ADMIN") {
      throw new ForbiddenException("Only admins can reorder lessons", ErrorCodes.FORBIDDEN);
    }

    // Validate all lessons belong to this course
    const existingLessons = await prisma.lesson.findMany({
      where: { courseId },
      select: { id: true },
    });
    const existingIds = new Set(existingLessons.map(l => l.id));
    const allValid = lessons.every(l => existingIds.has(l.id));
    if (!allValid) {
      throw new BadRequest("One or more lessons do not belong to this course", ErrorCodes.BAD_REQUEST);
    }

    // Update displayOrder for each lesson
    await Promise.all(
      lessons.map(({ id, displayOrder }) =>
        prisma.lesson.update({
          where: { id },
          data: { displayOrder },
        })
      )
    );

    res.json({ message: "Lessons reordered" });
  } catch (err) {
    if (err instanceof BadRequest || err instanceof ForbiddenException) throw err;
    throw new NotFoundException("Error reordering lessons", ErrorCodes.USER_NOT_FOUND);
  }
};