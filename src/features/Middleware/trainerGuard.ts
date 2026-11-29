import { NextFunction, Request, Response } from "express";
import { ErrorCodes } from "../Exception/root";
import { ForbiddenException } from "../Exception/forbidden";

// Allows ADMIN and TRAINER only. LEARNER (and unknown roles) receive 403.
export const TrainerGuard = (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  const user = req.user;
  if (user && (user.role === "ADMIN" || user.role === "TRAINER")) {
    next();
  } else {
    next(new ForbiddenException("Admin or trainer access required", ErrorCodes.FORBIDDEN));
  }
};