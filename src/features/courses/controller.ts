import { Request, Response } from "express";
import prisma from "../../prisma-client";
import { NotFoundException } from "../Exception/notfound-exception";
import { BadRequest } from "../Exception/bad-request";
import { ForbiddenException } from "../Exception/forbidden";
import { ErrorCodes } from "../Exception/root";

const courseSelect = {
  id: true,
  title: true,
  description: true,
  trainerId: true,
  status: true,
  createdAt: true,
  updatedAt: true,
};

const lessonSelect = {
  id: true,
  courseId: true,
  title: true,
  description: true,
  displayOrder: true,
  status: true,
  createdAt: true,
  updatedAt: true,
};

export const listCourses = async (req: Request, res: Response) => {
  try {
    const user = req.user as any;
    const where: any = {};

    // LEARNER can only see active (published) courses
    if (user.role === "LEARNER") {
      where.status = "ACTIVE";
    }

    const courses = await prisma.course.findMany({
      where,
      select: courseSelect,
      orderBy: { createdAt: "desc" },
    });

    res.json(courses);
  } catch (err) {
    throw new NotFoundException(
      "Some error while fetching courses",
      ErrorCodes.USER_NOT_FOUND,
    );
  }
};

export const getCourseWithLessons = async (req: Request, res: Response) => {
  try {
    const user = req.user as any;
    const { id } = req.params;

    const course = await prisma.course.findUnique({
      where: { id },
      select: {
        ...courseSelect,
        lessons: {
          orderBy: { displayOrder: "asc" },
          select: lessonSelect,
        },
      },
    });

    if (!course) {
      throw new NotFoundException("Course not found", ErrorCodes.USER_NOT_FOUND);
    }

    // LEARNER can only access active courses
    if (user.role === "LEARNER" && course.status !== "ACTIVE") {
      throw new NotFoundException("Course not found", ErrorCodes.USER_NOT_FOUND);
    }

    res.json(course);
  } catch (err) {
    if (err instanceof NotFoundException || err instanceof ForbiddenException) throw err;
    throw new NotFoundException("Error fetching course", ErrorCodes.USER_NOT_FOUND);
  }
};

export const createCourse = async (req: Request, res: Response) => {
  const { title, description, trainerId, status, lessons } = req.body;

  if (!title || !trainerId) {
    throw new BadRequest(
      "Title and trainerId are required",
      ErrorCodes.BAD_REQUEST,
    );
  }

  const existing = await prisma.course.findFirst({
    where: { title },
  });
  if (existing) {
    throw new BadRequest("Course title already exists", ErrorCodes.USER_ALREADY_EXISTS);
  }

  const trainer = await prisma.user.findUnique({
    where: { id: trainerId },
  });

  if (!trainer) {
    throw new BadRequest("Trainer not found", ErrorCodes.USER_NOT_FOUND);
  }

  if (trainer.role !== "TRAINER") {
    throw new BadRequest(
      "Assigned user must have TRAINER role",
      ErrorCodes.BAD_REQUEST,
    );
  }

  if (trainer.status !== "ACTIVE") {
    throw new BadRequest(
      "Trainer account is inactive",
      ErrorCodes.BAD_REQUEST,
    );
  }

  // Create course first
  const course = await prisma.course.create({
    data: {
      title,
      description: description || "",
      trainerId,
      status: status || "ACTIVE",
    },
    select: courseSelect,
  });

  // Create lessons if provided
  if (Array.isArray(lessons) && lessons.length > 0) {
    await Promise.all(
      lessons.map((lesson, index) =>
        prisma.lesson.create({
          data: {
            courseId: course.id,
            title: lesson.title,
            description: lesson.description || "",
            displayOrder: lesson.displayOrder !== undefined ? lesson.displayOrder : index,
            status: lesson.status || "ACTIVE",
          },
        })
      )
    );
  }

  // Return course with lessons
  const courseWithLessons = await prisma.course.findUnique({
    where: { id: course.id },
    select: {
      ...courseSelect,
      lessons: {
        orderBy: { displayOrder: "asc" },
        select: lessonSelect,
      },
    },
  });

  res.status(201).json({ message: "Course created", course: courseWithLessons });
};

export const updateCourse = async (req: Request, res: Response) => {
  const { id } = req.params;
  const { title, description, trainerId, status, lessons } = req.body;

  const course = await prisma.course.findUnique({ where: { id } });
  if (!course) {
    throw new NotFoundException("Course not found", ErrorCodes.USER_NOT_FOUND);
  }

  if (title) {
    const existing = await prisma.course.findFirst({
      where: { title, NOT: { id } },
    });
    if (existing) {
      throw new BadRequest("Course title already exists", ErrorCodes.USER_ALREADY_EXISTS);
    }
  }

  if (trainerId) {
    const trainer = await prisma.user.findUnique({
      where: { id: trainerId },
    });
    if (!trainer) {
      throw new BadRequest("Trainer not found", ErrorCodes.USER_NOT_FOUND);
    }
    if (trainer.role !== "TRAINER") {
      throw new BadRequest(
        "Assigned user must have TRAINER role",
        ErrorCodes.BAD_REQUEST,
      );
    }
    if (trainer.status !== "ACTIVE") {
      throw new BadRequest(
        "Trainer account is inactive",
        ErrorCodes.BAD_REQUEST,
      );
    }
  }

  // Update course
  const updated = await prisma.course.update({
    where: { id },
    data: {
      ...(title !== undefined && { title }),
      ...(description !== undefined && { description }),
      ...(trainerId !== undefined && { trainerId }),
      ...(status !== undefined && { status }),
    },
    select: courseSelect,
  });

  // Handle lessons if provided
  if (Array.isArray(lessons)) {
    // Get existing lessons
    const existingLessons = await prisma.lesson.findMany({
      where: { courseId: id },
      select: { id: true },
    });
    const existingIds = new Set(existingLessons.map(l => l.id));
    const incomingIds = new Set(
      lessons.filter(l => l.id).map(l => l.id)
    );

    // Delete lessons not in incoming
    const toDelete = [...existingIds].filter(id => !incomingIds.has(id));
    if (toDelete.length > 0) {
      // Check for videos before deleting
      const videoCount = await prisma.trainingVideo.count({
        where: { lessonId: { in: toDelete } },
      });
      if (videoCount > 0) {
        throw new BadRequest("Cannot delete lessons with associated videos", ErrorCodes.BAD_REQUEST);
      }
      await prisma.lesson.deleteMany({ where: { id: { in: toDelete } } });
    }

    // Update or create lessons
    for (const lesson of lessons) {
      if (lesson.id && existingIds.has(lesson.id)) {
        // Update existing
        await prisma.lesson.update({
          where: { id: lesson.id },
          data: {
            ...(lesson.title !== undefined && { title: lesson.title }),
            ...(lesson.description !== undefined && { description: lesson.description }),
            ...(lesson.displayOrder !== undefined && { displayOrder: lesson.displayOrder }),
            ...(lesson.status !== undefined && { status: lesson.status }),
          },
        });
      } else if (!lesson.id || !existingIds.has(lesson.id)) {
        // Create new
        await prisma.lesson.create({
          data: {
            courseId: id,
            title: lesson.title,
            description: lesson.description || "",
            displayOrder: lesson.displayOrder !== undefined ? lesson.displayOrder : 0,
            status: lesson.status || "ACTIVE",
          },
        });
      }
    }
  }

  // Return course with lessons
  const courseWithLessons = await prisma.course.findUnique({
    where: { id },
    select: {
      ...courseSelect,
      lessons: {
        orderBy: { displayOrder: "asc" },
        select: lessonSelect,
      },
    },
  });

  res.json({ message: "Course updated", course: courseWithLessons });
};

export const deleteCourse = async (req: Request, res: Response) => {
  const { id } = req.params;

  const course = await prisma.course.findUnique({ where: { id } });
  if (!course) {
    throw new NotFoundException("Course not found", ErrorCodes.USER_NOT_FOUND);
  }

  // Check for lessons with videos
  const lessons = await prisma.lesson.findMany({
    where: { courseId: id },
    select: { id: true },
  });
  const lessonIds = lessons.map(l => l.id);
  if (lessonIds.length > 0) {
    const videoCount = await prisma.trainingVideo.count({
      where: { lessonId: { in: lessonIds } },
    });
    if (videoCount > 0) {
      throw new BadRequest("Cannot delete course with lessons that have videos", ErrorCodes.BAD_REQUEST);
    }
  }

  await prisma.course.delete({ where: { id } });
  res.json({ message: "Course deleted" });
};
