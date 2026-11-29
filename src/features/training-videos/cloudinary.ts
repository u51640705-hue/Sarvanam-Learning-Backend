import { v2 as cloudinary } from "cloudinary";

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

export { cloudinary };

export const VIDEO_UPLOAD_OPTIONS = {
  resource_type: "video" as const,
  folder: "sarvanam/training-videos",
  chunk_size: 6000000, // 6MB chunks for large files
  timeout: 600000, // 10 minutes timeout
};

export const THUMBNAIL_UPLOAD_OPTIONS = {
  resource_type: "image" as const,
  folder: "sarvanam/training-thumbnails",
};

export const deleteCloudinaryAsset = async (publicId: string, resourceType: "video" | "image" = "video") => {
  try {
    const result = await cloudinary.uploader.destroy(publicId, { resource_type: resourceType });
    return result;
  } catch (error) {
    console.error("Cloudinary delete error:", error);
    throw error;
  }
};

export const getVideoInfo = async (publicId: string) => {
  try {
    const result = await cloudinary.api.resource(publicId, { resource_type: "video" });
    return result;
  } catch (error) {
    console.error("Cloudinary get video info error:", error);
    throw error;
  }
};