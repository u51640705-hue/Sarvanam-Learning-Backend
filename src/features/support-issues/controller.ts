import { Request, Response } from "express";
import prisma from "../../prisma-client";
import { NotFoundException } from "../Exception/notfound-exception";
import { BadRequest } from "../Exception/bad-request";
import { ErrorCodes } from "../Exception/root";
import { emitSupportIssueEvent } from "../../index";

const now = () => new Date();

const isValidObjectId = (id: string) => id && /^[0-9a-fA-F]{24}$/.test(id);

// Map frontend status strings to Prisma IssueStatus enum
const mapStatus = (status: string | undefined): string => {
  const s = String(status ?? "PENDING").trim();

  const statusMap: Record<string, string> = {
    pending: "PENDING",
    solved: "RESOLVED",
    closed: "CLOSED",
    resolved: "RESOLVED",
    cancelled: "CANCELLED",
  };

  return statusMap[s.toLowerCase()] ?? s;
};

const buildWhere = (user: any, query: any) => {
  // Support Issue Management is global: ADMIN and TRAINER share the same
  // dataset. No creator/handler/assignee-specific filtering is applied.
  const where: any = {};

  if (query.status) {
    where.status = query.status;
  }

  if (query.priority) {
    where.priority = query.priority;
  }

  if (query.category) {
    where.category = query.category;
  }

  return where;
};

export const createSupportIssue = async (req: Request, res: Response) => {
  const {
    title,
    description,
    category,
    priority,
    status,
    assignedTo,
    handler,
    contactPerson,
    contactNumber,
    isBug,
    remarks,
    date,
  } = req.body;

  const user = req.user as any;

  if (!title || !description || !category) {
    throw new BadRequest("Title, description, and category are required", ErrorCodes.BAD_REQUEST);
  }

  // Validate assignedTo if provided
  if (assignedTo && !isValidObjectId(assignedTo)) {
    throw new BadRequest("Invalid assignedTo user ID", ErrorCodes.BAD_REQUEST);
  }

  const issue = await prisma.supportIssue.create({
    data: {
      title,
      description,
      category,
      priority: priority || "MEDIUM",
      status: mapStatus(status),
      reportedBy: user.id,
      assignedTo: assignedTo && isValidObjectId(assignedTo) ? assignedTo : null,
      handler: handler || null,
      contactPerson: contactPerson || null,
      contactNumber: contactNumber || null,
      isBug: isBug === true || isBug === "true",
      remarks: remarks || null,
      date: date ? new Date(date) : null,
    },
    include: {
      reporter: { select: { id: true, username: true, email: true, role: true } },
      assignee: { select: { id: true, username: true, email: true, role: true } },
    },
  });

  res.status(201).json({ message: "Support issue created", issue });

  emitSupportIssueEvent("created", issue);
};

export const createSupportIssuesBatch = async (req: Request, res: Response) => {
  const { issues } = req.body;
  const user = req.user as any;

  if (!Array.isArray(issues) || issues.length === 0) {
    throw new BadRequest("issues array is required", ErrorCodes.BAD_REQUEST);
  }

  // Validate all issues and check for duplicates
  const dataToCreate = [];
  let duplicateCount = 0;

  for (const issue of issues) {
    if (!issue.title || !issue.description || !issue.category) {
      throw new BadRequest("Each issue needs title, description, and category", ErrorCodes.BAD_REQUEST);
    }

    // Check for duplicate: same title, description, category, reportedBy
    const existing = await prisma.supportIssue.findFirst({
      where: {
        title: issue.title,
        description: issue.description,
        category: issue.category,
        reportedBy: user.id,
      },
    });

    if (existing) {
      duplicateCount++;
      continue;
    }

    dataToCreate.push({
      title: issue.title,
      description: issue.description,
      category: issue.category,
      priority: issue.priority || "MEDIUM",
      status: mapStatus(issue.status),
      reportedBy: user.id,
      assignedTo: issue.assignedTo && isValidObjectId(issue.assignedTo) ? issue.assignedTo : null,
      handler: issue.handler || null,
      contactPerson: issue.contactPerson || null,
      contactNumber: issue.contactNumber || null,
      isBug: issue.isBug === true || issue.isBug === "true",
      remarks: issue.remarks || null,
      date: issue.date ? new Date(issue.date) : null,
    });
  }

  let result = { count: 0 };
  if (dataToCreate.length > 0) {
    const created = await Promise.all(
      dataToCreate.map((data) =>
        prisma.supportIssue.create({
          data,
          select: { id: true },
        })
      )
    );
    result = { count: created.length };
  }

  res.status(201).json({
    message: `Batch import complete`,
    count: result.count,
    duplicatesSkipped: duplicateCount,
  });

  emitSupportIssueEvent("batch_created", { count: result.count, duplicatesSkipped: duplicateCount });
};

export const listSupportIssues = async (req: Request, res: Response) => {
  const user = req.user as any;
  const where = buildWhere(user, req.query);

  const issues = await prisma.supportIssue.findMany({
    where,
    include: {
      reporter: { select: { id: true, username: true, email: true, role: true } },
      assignee: { select: { id: true, username: true, email: true, role: true } },
    },
    orderBy: { date: "asc" },
  });

  res.json(issues);
};

export const getSupportIssue = async (req: Request, res: Response) => {
  const { id } = req.params;

  if (!isValidObjectId(id)) {
    throw new BadRequest("Invalid issue ID", ErrorCodes.BAD_REQUEST);
  }

  const issue = await prisma.supportIssue.findUnique({
    where: { id },
    include: {
      reporter: { select: { id: true, username: true, email: true, role: true } },
      assignee: { select: { id: true, username: true, email: true, role: true } },
    },
  });

  if (!issue) {
    throw new NotFoundException("Support issue not found", ErrorCodes.USER_NOT_FOUND);
  }

  res.json(issue);
};

export const updateSupportIssue = async (req: Request, res: Response) => {
  const { id } = req.params;
  const {
    title,
    description,
    category,
    priority,
    status,
    assignedTo,
    handler,
    contactPerson,
    contactNumber,
    isBug,
    remarks,
  } = req.body;

  if (!isValidObjectId(id)) {
    throw new BadRequest("Invalid issue ID", ErrorCodes.BAD_REQUEST);
  }

  const issue = await prisma.supportIssue.findUnique({ where: { id } });
  if (!issue) {
    throw new NotFoundException("Support issue not found", ErrorCodes.USER_NOT_FOUND);
  }

  const updated = await prisma.supportIssue.update({
    where: { id },
    data: {
      ...(title !== undefined && { title }),
      ...(description !== undefined && { description }),
      ...(category !== undefined && { category }),
      ...(priority !== undefined && { priority }),
      ...(status !== undefined && { status: mapStatus(status) }),
      ...(assignedTo !== undefined && { assignedTo: assignedTo && isValidObjectId(assignedTo) ? assignedTo : null }),
      ...(handler !== undefined && { handler: handler || null }),
      ...(contactPerson !== undefined && { contactPerson: contactPerson || null }),
      ...(contactNumber !== undefined && { contactNumber: contactNumber || null }),
      ...(isBug !== undefined && { isBug: isBug === true || isBug === "true" }),
      ...(remarks !== undefined && { remarks: remarks || null }),
    },
    include: {
      reporter: { select: { id: true, username: true, email: true, role: true } },
      assignee: { select: { id: true, username: true, email: true, role: true } },
    },
  });

  res.json({ message: "Support issue updated", issue: updated });

  emitSupportIssueEvent("updated", updated);
};

export const deleteSupportIssue = async (req: Request, res: Response) => {
  const { id } = req.params;

  if (!isValidObjectId(id)) {
    throw new BadRequest("Invalid issue ID", ErrorCodes.BAD_REQUEST);
  }

  const issue = await prisma.supportIssue.findUnique({ where: { id } });
  if (!issue) {
    throw new NotFoundException("Support issue not found", ErrorCodes.USER_NOT_FOUND);
  }

  await prisma.supportIssue.delete({ where: { id } });
  res.json({ message: "Support issue deleted" });

  emitSupportIssueEvent("deleted", { id });
};
