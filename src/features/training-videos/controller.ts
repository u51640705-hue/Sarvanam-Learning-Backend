import { Request, Response } from "express";
import multer from "multer";
import prisma from "../../prisma-client";
import { NotFoundException } from "../Exception/notfound-exception";
import { BadRequest } from "../Exception/bad-request";
import { ForbiddenException } from "../Exception/forbidden";
import { ErrorCodes } from "../Exception/root";
import { cloudinary, deleteCloudinaryAsset } from "./cloudinary";

// Multer memory storage for Cloudinary uploads
const storage = multer.memoryStorage();

const fileFilter = (req: Request, file: Express.Multer.File, cb: multer.FileFilterCallback) => {
  const allowedVideoTypes = ["video/mp4", "video/webm", "video/ogg", "video/quicktime", "video/x-msvideo", "video/x-matroska"];
  const allowedImageTypes = ["image/jpeg", "image/png", "image/webp", "image/gif"];
  const allowedTypes = [...allowedVideoTypes, ...allowedImageTypes];
  
  if (allowedTypes.includes(file.mimetype)) {
    cb(null, true);
  } else {
    cb(new BadRequest("Invalid file type. Only video and image files allowed.", ErrorCodes.BAD_REQUEST));
  }
};

export const uploadMiddleware = multer({
  storage,
  fileFilter,
  limits: { fileSize: 500 * 1024 * 1024 }, // 500MB
});

const now = () => new Date();

const isValidObjectId = (id: string) => id && /^[0-9a-fA-F]{24}$/.test(id);

// Helper to resolve lessonId - handles both ObjectId and title (backward compat)
const resolveLessonId = async (lessonId: string, courseId: string) => {
  if (isValidObjectId(lessonId)) {
    const lesson = await prisma.lesson.findUnique({ where: { id: lessonId } });
    if (lesson && lesson.courseId === courseId) {
      return { lessonId: lesson.id, lessonTitle: lesson.title };
    }
    throw new BadRequest("Invalid lessonId for this course", ErrorCodes.BAD_REQUEST);
  }
  // Backward compat: lessonId might be a title string
  const lesson = await prisma.lesson.findFirst({ where: { title: lessonId, courseId } });
  if (lesson) {
    return { lessonId: lesson.id, lessonTitle: lesson.title };
  }
  throw new BadRequest("Invalid lessonId for this course", ErrorCodes.BAD_REQUEST);
};

const buildWhere = (user: any, query: any) => {
  const where: any = {};

  if (user.role === "LEARNER") {
    // Learners can only see published, non-hidden videos whose release date has arrived.
    // Query parameters such as ?hidden=true, ?upcoming=true, or ?isPublished=false
    // are intentionally ignored for learners — security overrides any client-supplied filter.
    where.isPublished = true;
    where.hidden = false;
    where.releaseDate = {
      lte: now(),
    };
  }

  if (user.role === "TRAINER") {
    // ADMIN and TRAINER see all videos regardless of uploader.
    // No trainerId ownership filter applied.
  }

  if (query.courseId) {
    where.courseId = query.courseId;
  }

  // Only apply isPublished/upcoming filters for non-learner roles.
  if (user.role !== "LEARNER") {
    if (query.isPublished !== undefined) {
      where.isPublished = query.isPublished === "true";
    }

    if (query.upcoming === "true") {
      where.isPublished = true;
      where.hidden = false;
      where.releaseDate = { gt: now() };
    }

    if (query.hidden !== undefined) {
      where.hidden = query.hidden === "true";
    }
  }

  return where;
};

export const listTrainingVideos = async (req: Request, res: Response) => {
  try {
    const user = req.user as any;
    const where = buildWhere(user, req.query);

    const videos = await prisma.trainingVideo.findMany({
      where,
      select: {
        id: true,
        title: true,
        description: true,
        courseId: true,
        trainerId: true,
        lessonId: true,
        lesson: true,
        videoUrl: true,
        thumbnailUrl: true,
        cloudinaryPublicId: true,
        cloudinaryThumbnailId: true,
        duration: true,
        format: true,
        isPublished: true,
        hidden: true,
        releaseDate: true,
        createdAt: true,
        updatedAt: true,
      },
      orderBy: { createdAt: "desc" },
    });

    res.json(videos);
  } catch (err) {
    throw new NotFoundException(
      "Error fetching training videos",
      ErrorCodes.USER_NOT_FOUND,
    );
  }
};

export const getTrainingVideo = async (req: Request, res: Response) => {
  try {
    const user = req.user as any;
    const { id } = req.params;

    const video = await prisma.trainingVideo.findUnique({ where: { id } });
    if (!video) {
      throw new NotFoundException("Video not found", ErrorCodes.USER_NOT_FOUND);
    }

    if (user.role === "LEARNER") {
      if (
        !video.isPublished ||
        video.hidden ||
        (video.releaseDate && video.releaseDate > now())
      ) {
        throw new NotFoundException("Video not found", ErrorCodes.USER_NOT_FOUND);
      }
    }

    res.json(video);
  } catch (err) {
    if (err instanceof NotFoundException || err instanceof ForbiddenException) throw err;
    throw new NotFoundException("Error fetching video", ErrorCodes.USER_NOT_FOUND);
  }
};

export const createTrainingVideo = async (req: Request, res: Response) => {
  const { title, description, courseId, lessonId, videoUrl, thumbnailUrl, isPublished, releaseDate, cloudinaryPublicId, cloudinaryThumbnailId, duration, format, hidden } = req.body;
  const user = req.user as any;

  if (!title || !courseId || !lessonId || !videoUrl) {
    throw new BadRequest("Title, courseId, lessonId, and videoUrl are required", ErrorCodes.BAD_REQUEST);
  }

  // Validate courseId is a valid ObjectId (not sidebar- prefix)
  if (courseId.startsWith("sidebar-")) {
    throw new BadRequest("Invalid courseId. Please create the course in Course Management first.", ErrorCodes.BAD_REQUEST);
  }

  const course = await prisma.course.findUnique({ where: { id: courseId } });
  if (!course) {
    throw new BadRequest("Course not found", ErrorCodes.USER_NOT_FOUND);
  }

  // Validate lessonId belongs to this course (handles both ObjectId and title for backward compat)
  const { lessonId: resolvedLessonId, lessonTitle } = await resolveLessonId(lessonId, courseId);

  const video = await prisma.trainingVideo.create({
    data: {
      title,
      description: description || "",
      courseId,
      trainerId: user.id,
      lessonId: resolvedLessonId,
      lesson: lessonTitle, // Keep for backward compatibility
      videoUrl,
      thumbnailUrl,
      cloudinaryPublicId,
      cloudinaryThumbnailId,
      duration,
      format,
      isPublished: isPublished || false,
      hidden: hidden || false,
      releaseDate: releaseDate ? new Date(releaseDate) : null,
    },
    select: {
      id: true,
      title: true,
      description: true,
      courseId: true,
      trainerId: true,
      lessonId: true,
      lesson: true,
      videoUrl: true,
      thumbnailUrl: true,
      cloudinaryPublicId: true,
      cloudinaryThumbnailId: true,
      duration: true,
      format: true,
      isPublished: true,
      hidden: true,
      releaseDate: true,
      createdAt: true,
    },
  });

  res.status(201).json({ message: "Training video created", video });
};

export const updateTrainingVideo = async (req: Request, res: Response) => {
  const { id } = req.params;
  const { title, description, courseId, lessonId, videoUrl, thumbnailUrl, isPublished, releaseDate, cloudinaryPublicId, cloudinaryThumbnailId, duration, format, hidden } = req.body;

  const video = await prisma.trainingVideo.findUnique({ where: { id } });
  if (!video) {
    throw new NotFoundException("Video not found", ErrorCodes.USER_NOT_FOUND);
  }

  if (courseId) {
    // Validate courseId is a valid ObjectId (not sidebar- prefix)
    if (courseId.startsWith("sidebar-")) {
      throw new BadRequest("Invalid courseId. Please create the course in Course Management first.", ErrorCodes.BAD_REQUEST);
    }
    const course = await prisma.course.findUnique({ where: { id: courseId } });
    if (!course) {
      throw new BadRequest("Course not found", ErrorCodes.USER_NOT_FOUND);
    }
  }

  // Validate lessonId if provided
  let resolvedLessonId: string | undefined;
  let resolvedLessonTitle: string | undefined;
  if (lessonId) {
    const targetCourseId = courseId || video.courseId;
    const result = await resolveLessonId(lessonId, targetCourseId);
    resolvedLessonId = result.lessonId;
    resolvedLessonTitle = result.lessonTitle;
  }

  const updated = await prisma.trainingVideo.update({
    where: { id },
    data: {
      ...(title !== undefined && { title }),
      ...(description !== undefined && { description }),
      ...(courseId !== undefined && { courseId }),
      ...(lessonId !== undefined && { 
        lessonId: resolvedLessonId, 
        lesson: resolvedLessonTitle 
      }),
      ...(videoUrl !== undefined && { videoUrl }),
      ...(thumbnailUrl !== undefined && { thumbnailUrl }),
      ...(cloudinaryPublicId !== undefined && { cloudinaryPublicId }),
      ...(cloudinaryThumbnailId !== undefined && { cloudinaryThumbnailId }),
      ...(duration !== undefined && { duration }),
      ...(format !== undefined && { format }),
      ...(isPublished !== undefined && { isPublished }),
      ...(hidden !== undefined && { hidden }),
      ...(releaseDate !== undefined && { releaseDate: releaseDate ? new Date(releaseDate) : null }),
    },
    select: {
      id: true,
      title: true,
      description: true,
      courseId: true,
      trainerId: true,
      lessonId: true,
      lesson: true,
      videoUrl: true,
      thumbnailUrl: true,
      cloudinaryPublicId: true,
      cloudinaryThumbnailId: true,
      duration: true,
      format: true,
      isPublished: true,
      hidden: true,
      releaseDate: true,
      updatedAt: true,
    },
  });

  res.json({ message: "Training video updated", video: updated });
};

export const deleteTrainingVideo = async (req: Request, res: Response) => {
  const { id } = req.params;

  const video = await prisma.trainingVideo.findUnique({ where: { id } });
  if (!video) {
    throw new NotFoundException("Video not found", ErrorCodes.USER_NOT_FOUND);
  }

  // Delete Cloudinary assets if they exist
  if (video.cloudinaryPublicId) {
    try {
      await deleteCloudinaryAsset(video.cloudinaryPublicId, "video");
    } catch (err) {
      console.error("Failed to delete video from Cloudinary:", err);
      // Continue with database deletion even if Cloudinary delete fails
    }
  }

  if (video.cloudinaryThumbnailId) {
    try {
      await deleteCloudinaryAsset(video.cloudinaryThumbnailId, "image");
    } catch (err) {
      console.error("Failed to delete thumbnail from Cloudinary:", err);
    }
  }

  await prisma.trainingVideo.delete({ where: { id } });
  res.json({ message: "Training video deleted" });
};

export const togglePublish = async (req: Request, res: Response) => {
  const { id } = req.params;
  const { isPublished } = req.body;

  const video = await prisma.trainingVideo.findUnique({ where: { id } });
  if (!video) {
    throw new NotFoundException("Video not found", ErrorCodes.USER_NOT_FOUND);
  }

  const updated = await prisma.trainingVideo.update({
    where: { id },
    data: { isPublished: isPublished ?? !video.isPublished },
    select: {
      id: true,
      title: true,
      isPublished: true,
      hidden: true,
      releaseDate: true,
    },
  });

  res.json({ message: "Publication status updated", video: updated });
};

export const getVideosByCourse = async (req: Request, res: Response) => {
  try {
    const user = req.user as any;
    const { courseId } = req.params;
    const where = buildWhere(user, { courseId });

    const videos = await prisma.trainingVideo.findMany({
      where,
      select: {
        id: true,
        title: true,
        description: true,
        courseId: true,
        trainerId: true,
        lessonId: true,
        lesson: true,
        videoUrl: true,
        thumbnailUrl: true,
        cloudinaryPublicId: true,
        cloudinaryThumbnailId: true,
        duration: true,
        format: true,
        isPublished: true,
        hidden: true,
        releaseDate: true,
        createdAt: true,
      },
      orderBy: { createdAt: "asc" },
    });

    res.json(videos);
  } catch (err) {
    throw new NotFoundException("Error fetching videos", ErrorCodes.USER_NOT_FOUND);
  }
};

export const getCompletedVideos = async (req: Request, res: Response) => {
  try {
    const user = req.user as any;
    // Derive the username from the authenticated token only.
    // Never trust a client-supplied ?username= query param (prevents IDOR).
    const username = user?.username || user?.email;

    if (!username) {
      throw new BadRequest("Authenticated user identity is missing", ErrorCodes.BAD_REQUEST);
    }

    // Get completed video IDs for this user
    const completedRecords = await prisma.completedVideo.findMany({
      where: { username },
      select: { videoId: true },
    });

    const completedVideoIds = completedRecords.map(r => r.videoId);

    res.json(completedVideoIds);
  } catch (err) {
    if (err instanceof BadRequest) throw err;
    throw new NotFoundException("Error fetching completed videos", ErrorCodes.USER_NOT_FOUND);
  }
};

// Cloudinary upload endpoints
const uploadToCloudinary = (buffer: Buffer, options: any): Promise<any> => {
  return new Promise((resolve, reject) => {
    const uploadStream = cloudinary.uploader.upload_stream(options, (error, result) => {
      if (error) {
        reject(error);
      } else {
        resolve(result);
      }
    });
    uploadStream.end(buffer);
  });
};

export const uploadVideoToCloudinary = async (req: Request, res: Response) => {
  try {
    if (!req.file) {
      throw new BadRequest("No video file uploaded", ErrorCodes.BAD_REQUEST);
    }

    const result = await uploadToCloudinary(req.file.buffer, {
      resource_type: "video",
      folder: "sarvanam/training-videos",
      chunk_size: 6000000,
      timeout: 600000,
    });

    res.json({
      message: "Video uploaded successfully",
      videoUrl: result.secure_url,
      cloudinaryPublicId: result.public_id,
      duration: result.duration,
      format: result.format,
    });
  } catch (err) {
    if (err instanceof BadRequest) throw err;
    console.error("Cloudinary video upload error:", err);
    throw new BadRequest("Video upload failed", ErrorCodes.BAD_REQUEST);
  }
};

export const uploadThumbnailToCloudinary = async (req: Request, res: Response) => {
  try {
    if (!req.file) {
      throw new BadRequest("No thumbnail file uploaded", ErrorCodes.BAD_REQUEST);
    }

    const result = await uploadToCloudinary(req.file.buffer, {
      resource_type: "image",
      folder: "sarvanam/training-thumbnails",
    });

    res.json({
      message: "Thumbnail uploaded successfully",
      thumbnailUrl: result.secure_url,
      cloudinaryThumbnailId: result.public_id,
    });
  } catch (err) {
    if (err instanceof BadRequest) throw err;
    console.error("Cloudinary thumbnail upload error:", err);
    throw new BadRequest("Thumbnail upload failed", ErrorCodes.BAD_REQUEST);
  }
};