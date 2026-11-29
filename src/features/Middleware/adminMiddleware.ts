import { NextFunction, Request, Response } from "express";
import { ErrorCodes } from "../Exception/root";
import { ForbiddenException } from "../Exception/forbidden";

export const AdminMiddleware = (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  const user = req.user;
  if (user && user.role === "ADMIN") {
    next();
  } else {
    next(new ForbiddenException("Admin access required", ErrorCodes.FORBIDDEN));
  }
};