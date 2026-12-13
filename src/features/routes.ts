import { Router } from "express";

import loginRouter from "./auth/login/routes";
import signupRouter from "./auth/signup/routes";
import OrdersRouter from "./orders/router";
import productRouter from "./products/router";
import UsersRouter from "./users/router";
import CoursesRouter from "./courses/router";
import TrainingVideosRouter from "./training-videos/router";
import NotificationsRouter from "./notifications/router";
import SupportIssuesRouter from "./support-issues/router";

const mainRouter = Router();

mainRouter.use("/auth", loginRouter);
mainRouter.use("/auth", signupRouter);
mainRouter.use("/products", productRouter);
mainRouter.use("/admin/users", UsersRouter);
mainRouter.use("/admin/courses", CoursesRouter);
mainRouter.use("/training-videos", TrainingVideosRouter);
mainRouter.use("/notifications", NotificationsRouter);
mainRouter.use("/support-issues", SupportIssuesRouter);
mainRouter.use("/orders", OrdersRouter);

export default mainRouter;
