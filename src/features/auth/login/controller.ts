import { compareSync } from "bcryptjs";
import { Request, Response } from "express";
import * as jwt from "jsonwebtoken";
import prisma from "../../../prisma-client";
import { JWT_SECRET } from "../../../secret";
import { BadRequest } from "../../Exception/bad-request";
import { NotFoundException } from "../../Exception/notfound-exception";
import { ErrorCodes } from "../../Exception/root";

export const loginController = async (
  req: Request,
  res: Response,
): Promise<any> => {
  const { email, password } = req.body;

  if (!email || !password) {
    throw new BadRequest(
      "Email/username and password are required",
      ErrorCodes.BAD_REQUEST,
    );
  }
  const user = await prisma.user.findFirst({
    where: { OR: [{ email }, { username: email }] },
  });

  if (!user) {
    throw new NotFoundException("User not found", ErrorCodes.USER_NOT_FOUND);
  }

  if (user.status !== "ACTIVE") {
    throw new BadRequest(
      "Account is inactive. Please contact administrator.",
      ErrorCodes.BAD_REQUEST,
    );
  }

  const isPasswordValid = compareSync(password, user!.password);

  if (!isPasswordValid) {
    throw new BadRequest("Invalid password", ErrorCodes.INVALID_PASSWORD);
  }

  const token = jwt.sign({ userId: user!.id }, JWT_SECRET, {
    expiresIn: "1h",
  });

  res.status(200).json({
    message: "Login successful",
    user: {
      id: user!.id,
      username: user!.username,
      email: user!.email,
      name: user!.name,
      role: user!.role,
      status: user!.status,
    },
    token,
  });
  //  catch (err: any) {
  //   if (err.name === "ZodError") {
  //     return next(
  //       new UnProcessableEntity(
  //         422,
  //         "Validation failed",
  //         ErrorCodes.UNPROCESSABLE_ENTITY,
  //         err.errors
  //       )
  //     );
  //   }
  //   console.log(err);
  //   return res.send(
  //     new UnProcessableEntity(
  //       422,
  //       "Internal server error",
  //       ErrorCodes.UNPROCESSABLE_ENTITY,
  //       err?.issues
  //     )
  //   );
  // }
};
