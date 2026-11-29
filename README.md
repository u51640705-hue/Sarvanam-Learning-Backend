# Sarvanam Learning Platform - Backend

Node.js/Express/TypeScript API with Prisma ORM and MongoDB Atlas for the Sarvanam Learning Platform.

## Features

- **Authentication**: JWT (1hr expiry), username/email login, role-based access (ADMIN/TRAINER/LEARNER)
- **User Management**: CRUD, trainer assignment validation
- **Course Management**: Full CRUD with embedded lesson management
- **Lesson Management**: CRUD + reordering per course
- **Training Video Management**: 
  - Cloudinary integration (500MB, chunked uploads, folder: `sarvanam/training-videos`)
  - YouTube/Vimeo/direct URL support
  - Scheduling with release dates
  - Publish/unpublish toggle
  - Trainer ownership enforcement
- **Video Completion Tracking**: Learner progress per course
- **Support Issues**: User-submitted issues with admin responses

## Tech Stack

- Node.js + Express + TypeScript
- Prisma ORM + MongoDB Atlas
- JWT (jsonwebtoken)
- Cloudinary (video/image storage)
- Multer (multipart upload handling)
- CORS configured for localhost:81 (IIS), localhost:3000, localhost:5000

## API Endpoints

### Auth
- `POST /api/auth/login` - Login
- `POST /api/auth/signup` - Learner registration

### Admin Users
- `GET /api/admin/users` - List users
- `POST /api/admin/users` - Create user
- `PUT /api/admin/users/:id` - Update user
- `DELETE /api/admin/users/:id` - Delete user (blocks if trainer has courses)

### Courses (Admin)
- `GET /api/admin/courses` - List (all for ADMIN, assigned for TRAINER)
- `GET /api/admin/courses/:id` - Get with lessons
- `POST /api/admin/courses` - Create (accepts `lessons[]`)
- `PUT /api/admin/courses/:id` - Update (accepts `lessons[]`)
- `DELETE /api/admin/courses/:id` - Delete

### Lessons
- `GET /api/admin/courses/:courseId/lessons` - List lessons
- `GET /api/admin/courses/:courseId/lessons/:id` - Get lesson
- `POST /api/admin/courses/:courseId/lessons` - Create lesson
- `PUT /api/admin/courses/:courseId/lessons/:id` - Update lesson
- `DELETE /api/admin/courses/:courseId/lessons/:id` - Delete lesson
- `PUT /api/admin/courses/:courseId/lessons/reorder` - Reorder lessons

### Training Videos
- `GET /api/training-videos` - List (filtered by role)
- `GET /api/training-videos/course/:courseId` - By course
- `GET /api/training-videos/completed` - Learner completions
- `GET /api/training-videos/:id` - Get video
- `POST /api/training-videos` - Create (accepts `lessonId`, Cloudinary fields)
- `PUT /api/training-videos/:id` - Update
- `DELETE /api/training-videos/:id` - Delete (removes Cloudinary assets)
- `PUT /api/training-videos/:id/publish` - Toggle publish
- `POST /api/training-videos/upload/video` - Upload to Cloudinary
- `POST /api/training-videos/upload/thumbnail` - Upload thumbnail to Cloudinary

## Environment Variables

```env
DATABASE_URL=mongodb+srv://<user>:<password>@<cluster>/<db>
JWT_SECRET=your_secret
PORT=5000
SEED_ADMIN_USERNAME=admin
SEED_ADMIN_PASSWORD=change_me
SEED_ADMIN_ROLE=ADMIN
CLOUDINARY_CLOUD_NAME=your_cloud_name
CLOUDINARY_API_KEY=your_api_key
CLOUDINARY_API_SECRET=your_api_secret
```

> Copy `.env` values from your own environment. Never commit real credentials.

## Development

```bash
npm install
npm run dev    # tsup --watch + nodemon
npm run build  # prisma generate + tsup
```

## Database

```bash
npx prisma db push      # Sync schema to MongoDB
npx prisma generate     # Regenerate Prisma Client
npx prisma studio       # Visual editor
```

## Deployment

- Build: `npm run build` → outputs to `dist/`
- Run: `npm start` (serves `dist/index.js`)
- Static uploads served from `/uploads` (legacy)
- Cloudinary URLs used for new uploads