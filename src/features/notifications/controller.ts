import { Request, Response } from "express";
import prisma from "../../prisma-client";
import { NotFoundException } from "../Exception/notfound-exception";
import { BadRequest } from "../Exception/bad-request";
import { ErrorCodes } from "../Exception/root";

const now = () => new Date();

// Normalized identity of a notification for deduplication. A video must
// have a single notification even when different types carry different
// message text (e.g. NEW_VIDEO vs RELEASED), so videoId takes precedence;
// the normalized message is the fallback for video-less notifications.
const normalizeText = (s?: string | null) => (s || "").trim().toLowerCase().replace(/\s+/g, " ");
const notificationKey = (n: { message?: string | null; title?: string | null; videoId?: string | null }) =>
  n.videoId ? `video:${n.videoId}` : `msg:${normalizeText(n.message || n.title)}`;

// One notification per video (and per message): a video already notified as
// NEW_VIDEO must not be notified again as RELEASED/UPCOMING, and repeated
// updates must not pile up duplicates.
const findDuplicateNotification = async (data: { type: string; message: string; videoId?: string }) => {
  if (data.videoId) {
    const byVideo = await prisma.notification.findFirst({
      where: { videoId: data.videoId },
      orderBy: { createdAt: "asc" },
    });
    if (byVideo) return byVideo;
  }
  if (data.message) {
    const byMessage = await prisma.notification.findFirst({
      where: { type: data.type, message: data.message },
      orderBy: { createdAt: "asc" },
    });
    if (byMessage) return byMessage;
  }
  return null;
};

// Create a notification record. Audience: LEARNER | ADMIN | ALL.
export const createNotification = async (data: {
  type: string;
  title: string;
  message: string;
  audience?: string;
  courseId?: string;
  videoId?: string;
  lessonId?: string;
  link?: string;
}) => {
  try {
    const duplicate = await findDuplicateNotification(data);
    if (duplicate) return duplicate;
    return await prisma.notification.create({
      data: {
        type: data.type,
        title: data.title,
        message: data.message,
        audience: data.audience || "LEARNER",
        courseId: data.courseId,
        videoId: data.videoId,
        lessonId: data.lessonId,
        link: data.link,
      },
    });
  } catch (err) {
    console.error("Failed to create notification:", err);
    return null;
  }
};

// Helper: notify about a newly uploaded (published or not) video.
export const notifyNewVideo = async (video: any, courseTitle: string, courseId: string) => {
  if (!video || !video.isPublished) return; // only notify for published videos
  if (video.hidden) return;
  const linkKey = courseId || courseTitle;
  if (!linkKey) return;
  await createNotification({
    type: "NEW_VIDEO",
    title: "New Training Video Available",
    message: `${video.title} - ${courseTitle}`,
    audience: "LEARNER",
    courseId,
    videoId: video.id,
    lessonId: video.lessonId || undefined,
    link: `/courses/${encodeURIComponent(linkKey)}`,
  });
};

// Helper: notify about a scheduled (future release) video.
export const notifyUpcomingVideo = async (video: any, courseTitle: string, courseId: string) => {
  if (!video || !video.isPublished || video.hidden) return;
  if (!video.releaseDate || new Date(video.releaseDate) <= now()) return;
  const linkKey = courseId || courseTitle;
  if (!linkKey) return;
  await createNotification({
    type: "UPCOMING_VIDEO",
    title: "Upcoming Training Video",
    message: `${video.title} - ${courseTitle}`,
    audience: "LEARNER",
    courseId,
    videoId: video.id,
    lessonId: video.lessonId || undefined,
    link: `/courses/${encodeURIComponent(linkKey)}`,
  });
};

// Helper: detect scheduled videos whose release date has arrived and create release notifications.
export const checkScheduledReleases = async () => {
  try {
    const released = await prisma.trainingVideo.findMany({
      where: {
        isPublished: true,
        releaseDate: { lte: now() },
      },
      select: { id: true, title: true, courseId: true, lessonId: true, hidden: true, releaseDate: true },
    });
    for (const v of released) {
      if (v.hidden) continue;
      const course = await prisma.course.findUnique({ where: { id: v.courseId }, select: { title: true, status: true } });
      if (!course || course.status !== "ACTIVE") continue;
      // Dedup: skip if a RELEASED notification already exists for this video.
      const existing = await prisma.notification.findFirst({
        where: { videoId: v.id, type: "RELEASED" },
      });
      if (existing) continue;
      await createNotification({
        type: "RELEASED",
        title: "New Training Video Released",
        message: `${v.title} - ${course.title}`,
        audience: "LEARNER",
        courseId: v.courseId,
        videoId: v.id,
        lessonId: v.lessonId || undefined,
        link: `/courses/${encodeURIComponent(v.courseId)}`,
      });
    }
  } catch (err) {
    console.error("checkScheduledReleases error:", err);
  }
};

export const listNotifications = async (req: Request, res: Response) => {
  try {
    const user = req.user as any;
    const limit = Math.min(parseInt(String(req.query.limit || "20")), 100);
    const skip = parseInt(String(req.query.skip || "0"));

    // Fetch extra candidates, collapse duplicates (keeping the newest,
    // since results are ordered createdAt desc), then apply skip/limit.
    const candidateLimit = Math.min(500, Math.max(limit + skip, (limit + skip) * 5));
    const fetched = await prisma.notification.findMany({
      where: { audience: { in: ["LEARNER", "ALL"] } },
      orderBy: { createdAt: "desc" },
      take: candidateLimit,
    });
    const seen = new Set<string>();
    const unique: typeof fetched = [];
    for (const n of fetched) {
      const key = notificationKey(n);
      if (key && seen.has(key)) continue;
      if (key) seen.add(key);
      unique.push(n);
    }
    const notifs = unique.slice(skip, skip + limit);

    const reads = await prisma.notificationRead.findMany({
      where: { userId: user.id, notificationId: { in: notifs.map((n) => n.id) } },
    });
    const readSet = new Set(reads.map((r) => r.notificationId));

    // Display format is "<Video Title> - <Course Title>". Normalize older
    // rows (long-form templates) at read time from the linked video/course;
    // fall back to the stored message when the video no longer exists.
    const videoIds = [...new Set(notifs.map((n) => n.videoId).filter(Boolean))] as string[];
    const videos = videoIds.length
      ? await prisma.trainingVideo.findMany({
          where: { id: { in: videoIds } },
          select: { id: true, title: true, courseId: true },
        })
      : [];
    const courseIds = [
      ...new Set([...videos.map((v) => v.courseId), ...notifs.map((n) => n.courseId)].filter(Boolean)),
    ] as string[];
    const courses = courseIds.length
      ? await prisma.course.findMany({
          where: { id: { in: courseIds } },
          select: { id: true, title: true },
        })
      : [];
    const videoById = new Map(videos.map((v) => [v.id, v]));
    const courseById = new Map(courses.map((c) => [c.id, c]));

    const result = notifs.map((n) => {
      const video = n.videoId ? videoById.get(n.videoId) : undefined;
      const courseTitle =
        (video ? courseById.get(video.courseId)?.title : undefined) ||
        (n.courseId ? courseById.get(n.courseId)?.title : undefined);
      const message = video?.title
        ? courseTitle
          ? `${video.title} - ${courseTitle}`
          : video.title
        : n.message;
      return {
        ...n,
        message,
        isRead: readSet.has(n.id),
      };
    });

    res.json(result);
  } catch (err) {
    throw new NotFoundException("Error fetching notifications", ErrorCodes.USER_NOT_FOUND);
  }
};

export const unreadCount = async (req: Request, res: Response) => {
  try {
    const user = req.user as any;
    const notifs = await prisma.notification.findMany({
      where: { audience: { in: ["LEARNER", "ALL"] } },
      select: { id: true, message: true, title: true, videoId: true },
    });
    const seen = new Set<string>();
    const uniqueIds: string[] = [];
    for (const n of notifs) {
      const key = notificationKey(n);
      if (key && seen.has(key)) continue;
      if (key) seen.add(key);
      uniqueIds.push(n.id);
    }
    const reads = await prisma.notificationRead.findMany({
      where: { userId: user.id, notificationId: { in: uniqueIds } },
      select: { notificationId: true },
    });
    const readSet = new Set(reads.map((r) => r.notificationId));
    const count = uniqueIds.filter((id) => !readSet.has(id)).length;
    res.json({ count });
  } catch (err) {
    throw new NotFoundException("Error fetching unread count", ErrorCodes.USER_NOT_FOUND);
  }
};

export const markRead = async (req: Request, res: Response) => {
  try {
    const user = req.user as any;
    const { id } = req.params;
    const existing = await prisma.notificationRead.findFirst({
      where: { notificationId: id, userId: user.id },
    });
    if (!existing) {
      await prisma.notificationRead.create({
        data: { notificationId: id, userId: user.id },
      });
    }
    res.json({ message: "Marked as read" });
  } catch (err) {
    throw new NotFoundException("Error marking notification", ErrorCodes.USER_NOT_FOUND);
  }
};