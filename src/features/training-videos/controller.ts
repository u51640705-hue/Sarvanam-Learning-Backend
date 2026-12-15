import { Request, Response } from "express";
import multer from "multer";
import fs from "fs";
import os from "os";
import path from "path";
import prisma from "../../prisma-client";
import { NotFoundException } from "../Exception/notfound-exception";
import { BadRequest } from "../Exception/bad-request";
import { ForbiddenException } from "../Exception/forbidden";
import { ErrorCodes } from "../Exception/root";
import { cloudinary, deleteCloudinaryAsset } from "./cloudinary";
import {
  notifyNewVideo,
  notifyUpcomingVideo,
} from "../notifications/controller";

// Temp directory for uploads (not permanent storage; files are deleted after Cloudinary upload)
const TEMP_UPLOAD_DIR = path.join(os.tmpdir(), "sarvanam-uploads");
if (!fs.existsSync(TEMP_UPLOAD_DIR)) {
  fs.mkdirSync(TEMP_UPLOAD_DIR, { recursive: true });
}

// Disk storage for temporary upload files (avoids buffering large files entirely in memory)
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, TEMP_UPLOAD_DIR);
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + "-" + Math.round(Math.random() * 1e9);
    cb(null, `${uniqueSuffix}-${file.originalname}`);
  },
});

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

// Resolve the set of ACTIVE course IDs. Learner video visibility is scoped to
// videos whose parent course is ACTIVE. The trainingVideo model stores courseId
// as a plain ObjectId string (no Prisma relation), so we resolve active courses
// explicitly instead of using a nested relation filter.
const getActiveCourseIds = async (): Promise<string[]> => {
  const activeCourses = await prisma.course.findMany({
    where: { status: "ACTIVE" },
    select: { id: true },
  });
  return activeCourses.map((c) => c.id);
};

const buildWhere = async (user: any, query: any) => {
  const where: any = {};
  const search = typeof query.search === "string" ? query.search.trim() : "";

  if (user.role === "LEARNER") {
    // Learner visibility is enforced entirely on the backend. Client-supplied
    // filters (?hidden=, ?isPublished=, ?upcoming=, ?courseId=) cannot broaden
    // access. A video is visible only when ALL of the following hold:
    //   - it is published (isPublished = true)
    //   - it is not hidden (hidden !== true; legacy docs without the field count
    //     as not hidden)
    //   - its releaseDate is null (immediately available) OR has already arrived
    //   - its parent course is ACTIVE
    // Uploader / trainer assignment is intentionally NOT considered.
    // NOTE: `hidden` is filtered in JS below because legacy documents in MongoDB
    // do not contain the `hidden` field, and Prisma's `hidden: false` filter
    // excludes documents where the field is absent.
    where.isPublished = true;
    where.releaseDate = { lte: now() };

    const activeCourseIds = await getActiveCourseIds();

    if (query.courseId) {
      where.courseId = activeCourseIds.includes(query.courseId)
        ? query.courseId
        : "__no_active_course__";
    } else {
      where.courseId = { in: activeCourseIds };
    }
  } else {
    // ADMIN + TRAINER: complete global catalog regardless of uploader, course
    // assignment, or visibility status. No trainerId ownership filter is applied.
    if (query.courseId) {
      where.courseId = query.courseId;
    }

    if (query.isPublished !== undefined) {
      where.isPublished = query.isPublished === "true";
    }

    if (query.upcoming === "true") {
      where.isPublished = true;
      where.releaseDate = { gt: now() };
    }

    if (query.hidden !== undefined) {
      where.hidden = query.hidden === "true";
    }
  }

  // Server-side text search (case-insensitive, trimmed). Strict rules:
  //   - Query is split into tokens (>= 2 chars); EVERY token must match
  //     somewhere (AND across tokens), so one keyword cannot flood results
  //     with unrelated videos.
  //   - Matching is substring-based, so middle text (e.g. "obile" in
  //     "Mobile") still finds the video.
  //   - A token matches title, description, stored lesson name, course
  //     name, or lesson name.
  // Applied as AND clauses on top of the role restrictions above, so search
  // can never broaden what a LEARNER is allowed to see.
  if (search) {
    const tokens = search
      .toLowerCase()
      .split(/\s+/)
      .filter((t: string) => t.length >= 2);

    if (tokens.length > 0) {
      const andConditions: any[] = await Promise.all(
        tokens.map(async (token: string) => {
          const [matchedCourses, matchedLessons] = await Promise.all([
            prisma.course.findMany({
              where: { title: { contains: token, mode: "insensitive" } },
              select: { id: true },
            }),
            prisma.lesson.findMany({
              where: { title: { contains: token, mode: "insensitive" } },
              select: { id: true },
            }),
          ]);

          const orConditions: any[] = [
            { title: { contains: token, mode: "insensitive" } },
            { description: { contains: token, mode: "insensitive" } },
            { lesson: { contains: token, mode: "insensitive" } },
          ];
          if (matchedCourses.length > 0) {
            orConditions.push({ courseId: { in: matchedCourses.map((c) => c.id) } });
          }
          if (matchedLessons.length > 0) {
            orConditions.push({ lessonId: { in: matchedLessons.map((l) => l.id) } });
          }
          return { OR: orConditions };
        })
      );

      where.AND = andConditions;
    } else {
      // Search text present but no token of 2+ chars: strict no-match.
      where.id = { in: [] };
    }
  }

  return where;
};

export const listTrainingVideos = async (req: Request, res: Response) => {
  try {
    const user = req.user as any;
    const where = await buildWhere(user, req.query);
    const search = typeof req.query.search === "string" ? req.query.search.trim() : "";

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
      // Fetch a wider candidate set for relevance ranking, then return top 20.
      ...(search ? { take: 100 } : {}),
    });

    // Legacy documents may omit `hidden`; treat absent as not hidden. Only
    // applied for learners â€” admins/trainers manage visibility explicitly.
    const visible =
      user.role === "LEARNER"
        ? videos.filter((v: any) => v.hidden !== true)
        : videos;

    // For search results, resolve display course/lesson titles (courseId is a
    // plain string with no Prisma relation). Sidebar-legacy courseIds
    // ("sidebar-<Title>") resolve to the title itself.
    if (search && visible.length > 0) {
      const courseIds = Array.from(
        new Set(
          visible
            .map((v: any) => v.courseId)
            .filter((id: any) => typeof id === "string" && /^[0-9a-fA-F]{24}$/.test(id))
        )
      ) as string[];
      const lessonIds = Array.from(
        new Set(
          visible
            .map((v: any) => v.lessonId)
            .filter((id: any) => typeof id === "string" && /^[0-9a-fA-F]{24}$/.test(id))
        )
      ) as string[];

      const [courses, lessons] = await Promise.all([
        courseIds.length > 0
          ? prisma.course.findMany({ where: { id: { in: courseIds } }, select: { id: true, title: true } })
          : Promise.resolve([] as { id: string; title: string }[]),
        lessonIds.length > 0
          ? prisma.lesson.findMany({ where: { id: { in: lessonIds } }, select: { id: true, title: true } })
          : Promise.resolve([] as { id: string; title: string }[]),
      ]);

      const courseTitleById = new Map(courses.map((c) => [c.id, c.title]));
      const lessonTitleById = new Map(lessons.map((l) => [l.id, l.title]));

      const enriched = visible.map((v: any) => ({
        ...v,
        courseTitle:
          courseTitleById.get(v.courseId) ||
          (typeof v.courseId === "string" && v.courseId.startsWith("sidebar-")
            ? v.courseId.replace("sidebar-", "")
            : v.course || ""),
        lessonTitle: v.lesson || lessonTitleById.get(v.lessonId) || "",
      }));

      // Strict relevance ranking: title matches first, then course/lesson
      // matches, then description-only matches. Stable sort keeps the
      // existing createdAt-desc order within each rank.
      const tokens = search
        .toLowerCase()
        .split(/\s+/)
        .filter((t: string) => t.length >= 2);
      const scoreVideo = (v: any) => {
        const title = (v.title || "").toLowerCase();
        const courseName = (v.courseTitle || "").toLowerCase();
        const lessonName = (v.lesson || v.lessonTitle || "").toLowerCase();
        if (tokens.some((t) => title.includes(t))) return 3;
        if (tokens.some((t) => courseName.includes(t) || lessonName.includes(t))) return 2;
        return 1;
      };
      enriched.sort((a: any, b: any) => scoreVideo(b) - scoreVideo(a));

      return res.json(enriched.slice(0, 20));
    }

    res.json(visible);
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
      // Enforce the full learner eligibility rule on direct ID lookups too, so a
      // learner cannot fetch a restricted video by guessing/knowing its ID.
      // A null releaseDate counts as immediately available.
      let courseActive = false;
      if (video.courseId) {
        const course = await prisma.course.findUnique({
          where: { id: video.courseId },
          select: { status: true },
        });
        courseActive = !!course && course.status === "ACTIVE";
      }

      if (
        !video.isPublished ||
        video.hidden ||
        (video.releaseDate && video.releaseDate > now()) ||
        !courseActive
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

  // Generate notifications after successful creation (fire-and-forget).
  const courseInfo = await prisma.course.findUnique({ where: { id: courseId }, select: { title: true, status: true } });
  if (courseInfo && courseInfo.status === "ACTIVE") {
    if (video.isPublished && !video.hidden) {
      if (video.releaseDate && new Date(video.releaseDate) > now()) {
        notifyUpcomingVideo(video, courseInfo.title, courseId);
      } else {
        notifyNewVideo(video, courseInfo.title, courseId);
      }
    }
  }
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

  // Generate upcoming notification if release date set to future (fire-and-forget).
  if (updated.isPublished && !updated.hidden && updated.releaseDate && new Date(updated.releaseDate) > now()) {
    const courseInfo = await prisma.course.findUnique({ where: { id: updated.courseId }, select: { title: true, status: true } });
    if (courseInfo && courseInfo.status === "ACTIVE") {
      notifyUpcomingVideo(updated, courseInfo.title, updated.courseId);
    }
  }
};

export const deleteTrainingVideo = async (req: Request, res: Response) => {
  const { id } = req.params;

  if (!isValidObjectId(id)) {
    throw new BadRequest("Invalid video ID", ErrorCodes.BAD_REQUEST);
  }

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
    const where = await buildWhere(user, { courseId });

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

    const visible = videos.filter((v: any) => v.hidden !== true);

    res.json(visible);
  } catch (err) {
    throw new NotFoundException("Error fetching videos", ErrorCodes.USER_NOT_FOUND);
  }
};

export const getCompletedVideos = async (req: Request, res: Response) => {
  try {
    // Derive the username from the authenticated token only.
    // Never trust a client-supplied ?username= query param (prevents IDOR).
    const user = req.user as any;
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
// Stream a temp file to Cloudinary with chunked upload. Deletes the temp file
// after the upload attempt (success or failure) — never stored permanently.
const uploadFileToCloudinary = async (filePath: string, options: any): Promise<any> => {
  try {
    const result = await cloudinary.uploader.upload(filePath, {
      ...options,
      resource_type: options.resource_type || "auto",
    });
    return result;
  } finally {
    try {
      fs.unlinkSync(filePath);
    } catch {}
  }
};

export const uploadVideoToCloudinary = async (req: Request, res: Response) => {
  try {
    if (!req.file) {
      throw new BadRequest("No video file uploaded", ErrorCodes.BAD_REQUEST);
    }

    const result = await uploadFileToCloudinary(req.file.path, {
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
    const e: any = err;
    const msg = e?.message ?? String(e);
    const httpCode = e?.http_code;

    // Map Cloudinary errors to user-friendly messages and status codes
    let userMessage = `Video upload failed: ${msg}`;
    let status = 400;

    if (httpCode === 413 || /(too large|entity too large|file size|exceeds)/i.test(msg)) {
      userMessage = "Video file is too large. Please use a smaller video file.";
      status = 413;
    } else if (/ (authentication|api_key|cloud_name|unauthorized|invalid credentials)/i.test(msg)) {
      userMessage = "Video upload service is not configured. Please contact support.";
      status = 500;
    }

    console.error("Cloudinary video upload error:", err);
    const error = new BadRequest(userMessage, ErrorCodes.BAD_REQUEST);
    (error as any).status = status;
    throw error;
  }
};

export const uploadThumbnailToCloudinary = async (req: Request, res: Response) => {
  try {
    if (!req.file) {
      throw new BadRequest("No thumbnail file uploaded", ErrorCodes.BAD_REQUEST);
    }

    const result = await uploadFileToCloudinary(req.file.path, {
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
    const e: any = err;
    const msg = e?.message ?? String(e);
    const httpCode = e?.http_code;

    let userMessage = `Thumbnail upload failed: ${msg}`;
    let status = 400;

    if (httpCode === 413 || /(too large|entity too large|file size|exceeds)/i.test(msg)) {
      userMessage = "Image file is too large. Please use a smaller image.";
      status = 413;
    } else if (/ (authentication|api_key|cloud_name|unauthorized|invalid credentials)/i.test(msg)) {
      userMessage = "Image upload service is not configured. Please contact support.";
      status = 500;
    }

    console.error("Cloudinary thumbnail upload error:", err);
    const error = new BadRequest(userMessage, ErrorCodes.BAD_REQUEST);
    (error as any).status = status;
    throw error;
  }
};
