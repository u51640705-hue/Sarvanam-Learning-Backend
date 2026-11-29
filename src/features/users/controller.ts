import { Request, Response } from "express";
import { hashSync } from "bcryptjs";
import prisma from "../../prisma-client";
import { NotFoundException } from "../Exception/notfound-exception";
import { BadRequest } from "../Exception/bad-request";
import { ErrorCodes } from "../Exception/root";

export const listUsers = async (req: Request, res: Response) => {
  try {
    const users = await prisma.user.findMany({
      select: {
        id: true,
        username: true,
        name: true,
        email: true,
        role: true,
        status: true,
        createdAt: true,
        updatedAt: true,
      },
      orderBy: { createdAt: "desc" },
    });

    res.json(users);
  } catch (err) {
    throw new NotFoundException(
      "Some error while fetching users",
      ErrorCodes.USER_NOT_FOUND,
    );
  }
};

export const createUser = async (req: Request, res: Response) => {
  const { username, name, email, password, role, status } = req.body;
  if (!username || !name || !email || !password) {
    throw new BadRequest(
      "Username, name, email and password are required",
      ErrorCodes.BAD_REQUEST,
    );
  }
  const existing = await prisma.user.findFirst({
    where: { OR: [{ email }, { username }] },
  });
  if (existing) {
    throw new BadRequest("Email or username already exists", ErrorCodes.USER_ALREADY_EXISTS);
  }
  const user = await prisma.user.create({
    data: {
      username,
      name,
      email,
      password: hashSync(password, 10),
      role: role || "LEARNER",
      status: status || "ACTIVE",
    },
    select: {
      id: true,
      username: true,
      name: true,
      email: true,
      role: true,
      status: true,
      createdAt: true,
    },
  });

  res.status(201).json({ message: "User created", user });
};

export const updateUser = async (req: Request, res: Response) => {
  const { id } = req.params;
  const { role, status, name, email, username, password } = req.body;
  const user = await prisma.user.findUnique({ where: { id } });
  if (!user) {
    throw new NotFoundException("User not found", ErrorCodes.USER_NOT_FOUND);
  }
  const updated = await prisma.user.update({
    where: { id },
    data: {
      ...(role !== undefined && { role }),
      ...(status !== undefined && { status }),
      ...(name !== undefined && { name }),
      ...(email !== undefined && { email }),
      ...(username !== undefined && { username }),
      ...(password !== undefined && password.trim() !== "" && { password: hashSync(password, 10) }),
    },
    select: {
      id: true,
      username: true,
      name: true,
      email: true,
      role: true,
      status: true,
      updatedAt: true,
    },
  });

  res.json({ message: "User updated", user: updated });
};

export const deleteUser = async (req: Request, res: Response) => {
  const { id } = req.params;
  const user = await prisma.user.findUnique({ where: { id } });
  if (!user) {
    throw new NotFoundException("User not found", ErrorCodes.USER_NOT_FOUND);
  }

  if (user.role === "TRAINER") {
    const assignedCourses = await prisma.course.findFirst({
      where: { trainerId: id },
    });
    if (assignedCourses) {
      throw new BadRequest(
        "Cannot delete trainer with assigned courses. Reassign or delete courses first.",
        ErrorCodes.BAD_REQUEST,
      );
    }
  }

  await prisma.user.delete({ where: { id } });
  res.json({ message: "User deleted" });
};
