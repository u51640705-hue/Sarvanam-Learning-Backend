import { PrismaClient } from "@prisma/client";
import express from "express";
import { createServer } from "http";
import { Server } from "socket.io";
import { errormiddleware } from "./features/Middleware/errors";
import mainRouter from "./features/routes";
import { checkScheduledReleases } from "./features/notifications/controller";
import { Port } from "./secret";

const app = express();
const httpServer = createServer(app);
const io = new Server(httpServer, {
  cors: {
    origin: "*",
    credentials: true,
  },
});

// Parse JSON bodies
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Emit support issue events to connected clients
export const emitSupportIssueEvent = (event: string, data: any) => {
  io.emit("support-issue", { event, data });
};

io.on("connection", (socket) => {
  console.log("Client connected:", socket.id);
  socket.on("disconnect", () => {
    console.log("Client disconnected:", socket.id);
  });
});

const cors = require("cors");

app.use(
  cors({
    origin: "*",
    credentials: true,
  })
);

app.use(express.json());

export const prisma = new PrismaClient();

app.use("/api", mainRouter);

app.use(errormiddleware);

const startServer = (port: number, attempts = 3) => {
  const server = httpServer.listen(port, () => {
    console.log(`Server is running on port ${port}`);
    console.log("CTR + C to exit");
  });

  server.on("error", (err: any) => {
    if (err && err.code === "EADDRINUSE") {
      console.error(`Port ${port} is already in use.`);
      if (attempts > 0) {
        const nextPort = port + 1;
        console.log(`Trying port ${nextPort}...`);
        setTimeout(() => startServer(nextPort, attempts - 1), 500);
      } else {
        console.error("No available ports. Exiting.");
        process.exit(1);
      }
    } else {
      console.error("Server error:", err);
      process.exit(1);
    }
  });
};

// Periodically detect scheduled videos whose release date has arrived.
setInterval(() => {
  checkScheduledReleases();
}, 60 * 1000);
checkScheduledReleases();

startServer(Port);
