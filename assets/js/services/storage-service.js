/**
 * Firebase Storage Service
 * Handles private scholarship document uploads and restricted lesson PDF URL resolution.
 */
import {
  ref,
  uploadBytes,
  getDownloadURL
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-storage.js";
import { storage } from "../firebase.js";

const ALLOWED_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp"];
const MAX_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB

export function validateUploadFile(file) {
  if (!file) return "No file selected.";
  if (!ALLOWED_TYPES.includes(file.type)) {
    return "Unsupported file format. Please upload a PDF, JPG, PNG, or WEBP document.";
  }
  if (file.size > MAX_SIZE_BYTES) {
    return "File exceeds the 5 MB maximum size limit.";
  }
  return null;
}

/**
 * Uploads a private scholarship supporting document under scholarships/{uid}/{courseId}/{timestamp}_{filename}.
 */
export async function uploadScholarshipDocument(studentUid, courseId, file) {
  const errorMsg = validateUploadFile(file);
  if (errorMsg) {
    throw new Error(errorMsg);
  }

  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
  const storagePath = `scholarships/${studentUid}/${courseId}/${Date.now()}_${safeName}`;
  const storageRef = ref(storage, storagePath);

  await uploadBytes(storageRef, file, {
    contentType: file.type,
    customMetadata: {
      uploadedBy: studentUid,
      courseId
    }
  });

  return storagePath;
}

/**
 * Resolves a restricted storage path to a temporary signed download URL.
 * Enforced by storage.rules (requires valid enrollment or ownership/admin).
 */
export async function resolveProtectedFileUrl(storagePath) {
  if (!storagePath) return null;
  const fileRef = ref(storage, storagePath);
  return await getDownloadURL(fileRef);
}
