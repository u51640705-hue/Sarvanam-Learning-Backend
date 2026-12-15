import { Request, Response } from "express";
import prisma from "../../prisma-client";
import { NotFoundException } from "../Exception/notfound-exception";
import { BadRequest } from "../Exception/bad-request";
import { ErrorCodes } from "../Exception/root";

const now = () => new Date();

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
    message: `A new training video, "${video.title}", has been added to the ${courseTitle} course. Start watching now!`,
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
  const dateStr = new Date(video.releaseDate).toLocaleDateString();
  await createNotification({
    type: "UPCOMING_VIDEO",
    title: "Upcoming Training Video",
    message: `A new training video, "${video.title}", is scheduled to be available on ${dateStr}.`,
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
        message: `The scheduled video, "${v.title}", is now available in the ${course.title} course. Start learning!`,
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

    const notifs = await prisma.notification.findMany({
      where: { audience: { in: ["LEARNER", "ALL"] } },
      orderBy: { createdAt: "desc" },
      take: limit,
      skip,
    });

    const reads = await prisma.notificationRead.findMany({
      where: { userId: user.id, notificationId: { in: notifs.map((n) => n.id) } },
    });
    const readSet = new Set(reads.map((r) => r.notificationId));

    const result = notifs.map((n) => ({
      ...n,
      isRead: readSet.has(n.id),
    }));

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
      select: { id: true },
    });
    const reads = await prisma.notificationRead.findMany({
      where: { userId: user.id, notificationId: { in: notifs.map((n) => n.id) } },
      select: { notificationId: true },
    });
    const readSet = new Set(reads.map((r) => r.notificationId));
    const count = notifs.filter((n) => !readSet.has(n.id)).length;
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