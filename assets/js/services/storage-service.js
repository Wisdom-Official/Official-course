/**
 * FILE PATH: assets/js/services/storage-service.js
 * Base64 Encoding, Google Drive Direct PDF Download Link Converter & Bulletproof Single-Device Session Guard
 */
import {
  collection,
  doc,
  addDoc,
  getDoc,
  setDoc,
  onSnapshot,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";
import { signOut } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import { auth, db } from "../firebase.js";

const ALLOWED_TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf"];
const MAX_RAW_SIZE_BYTES = 2 * 1024 * 1024;
const SESSION_KEY = "ila_device_session_id";

/**
 * Generates or retrieves the current browser's unique session token.
 */
export function getLocalSessionId() {
  let sid = localStorage.getItem(SESSION_KEY);
  if (!sid) {
    sid = `SES_${Date.now()}_${Math.random().toString(36).substring(2, 12)}`;
    localStorage.setItem(SESSION_KEY, sid);
  }
  return sid;
}

/**
 * Registers this device as the sole active session in Firestore users/{uid}.
 * Uses setDoc with merge:true so it never fails even if the user doc is newly created or missing fields.
 */
export async function claimSingleDeviceSession(uid) {
  if (!uid) return null;
  const sessionId = `SES_${Date.now()}_${Math.random().toString(36).substring(2, 12)}`;
  localStorage.setItem(SESSION_KEY, sessionId);

  try {
    await setDoc(
      doc(db, "users", uid),
      {
        uid,
        activeSessionId: sessionId,
        lastLoginAt: serverTimestamp()
      },
      { merge: true }
    );
  } catch (err) {
    console.warn("Session claim update notice:", err);
  }
  return sessionId;
}

/**
 * Real-time listener that signs out the current browser ONLY when another device
 * genuinely writes a different activeSessionId after login.
 */
export function enforceSingleDeviceSession(uid, onForcedLogout = null) {
  if (!uid) return () => {};
  let isUnmounted = false;

  const unsubscribe = onSnapshot(doc(db, "users", uid), async (snap) => {
    if (isUnmounted || !snap.exists()) return;
    const data = snap.data();
    const remoteSid = data.activeSessionId;
    const localSid = localStorage.getItem(SESSION_KEY);

    // Ignore if localSid is still initializing or if remoteSid hasn't been set yet
    if (!remoteSid || !localSid) return;

    if (remoteSid !== localSid) {
      isUnmounted = true;
      unsubscribe();
      localStorage.removeItem(SESSION_KEY);
      await signOut(auth);
      if (typeof onForcedLogout === "function") {
        onForcedLogout();
      } else {
        window.location.href = "../auth/login.html?reason=concurrent_device";
      }
    }
  });

  return () => {
    isUnmounted = true;
    unsubscribe();
  };
}

/**
 * Converts any Google Drive share link into a direct automatic file download URL.
 * Example:
 * https://drive.google.com/file/d/FILE_ID/view?usp=sharing
 * -> https://drive.google.com/uc?export=download&id=FILE_ID
 */
export function convertGoogleDriveToDirectDownload(rawUrl) {
  const clean = String(rawUrl || "").trim();
  if (!clean) return "";

  const fileIdMatch =
    clean.match(/\/file\/d\/([a-zA-Z0-9_-]+)/) ||
    clean.match(/[?&]id=([a-zA-Z0-9_-]+)/);

  if (fileIdMatch && fileIdMatch[1]) {
    return `https://drive.google.com/uc?export=download&id=${fileIdMatch[1]}`;
  }
  return clean;
}

/**
 * Validates and compresses images (or encodes small PDFs) into Base64 Data URLs
 * safely within Firestore's 1 MiB document limit.
 */
export async function fileToCompressedBase64(file) {
  if (!file) throw new Error("No file selected.");
  if (!ALLOWED_TYPES.includes(file.type)) {
    throw new Error("Unsupported file format. Please upload a JPG, PNG, WEBP image or PDF.");
  }
  if (file.size > MAX_RAW_SIZE_BYTES) {
    throw new Error("File exceeds the 2 MB size limit.");
  }

  if (file.type.startsWith("image/")) {
    return await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (e) => {
        const img = new Image();
        img.onload = () => {
          const maxDim = 1200;
          let width = img.width;
          let height = img.height;
          if (width > maxDim || height > maxDim) {
            if (width > height) {
              height = Math.round((height * maxDim) / width);
              width = maxDim;
            } else {
              width = Math.round((width * maxDim) / height);
              height = maxDim;
            }
          }
          const canvas = document.createElement("canvas");
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext("2d");
          ctx.drawImage(img, 0, 0, width, height);
          const dataUrl = canvas.toDataURL("image/jpeg", 0.78);
          if (dataUrl.length > 850000) {
            reject(new Error("Compressed image is still too large for Firestore. Please upload a smaller image."));
            return;
          }
          resolve({
            base64Data: dataUrl,
            mimeType: "image/jpeg",
            fileName: file.name
          });
        };
        img.onerror = () => reject(new Error("Invalid image file."));
        img.src = e.target.result;
      };
      reader.onerror = () => reject(new Error("Failed to read file."));
      reader.readAsDataURL(file);
    });
  }

  if (file.size > 650 * 1024) {
    throw new Error("PDF documents must be under 650 KB for Base64 Firestore storage (or use a Google Drive share link).");
  }

  return await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      resolve({
        base64Data: e.target.result,
        mimeType: file.type,
        fileName: file.name
      });
    };
    reader.onerror = () => reject(new Error("Failed to encode document."));
    reader.readAsDataURL(file);
  });
}

export async function uploadScholarshipDocument(studentUid, courseId, file) {
  const encoded = await fileToCompressedBase64(file);

  const docRef = await addDoc(collection(db, "encodedDocuments"), {
    ownerUid: studentUid,
    courseId,
    category: "scholarship_proof",
    fileName: encoded.fileName,
    mimeType: encoded.mimeType,
    base64Data: encoded.base64Data,
    createdAt: serverTimestamp()
  });

  return `b64doc:${docRef.id}`;
}

export async function uploadLessonBase64Material(adminUid, courseId, file) {
  const encoded = await fileToCompressedBase64(file);

  const docRef = await addDoc(collection(db, "encodedDocuments"), {
    ownerUid: adminUid,
    courseId,
    category: "lesson_material",
    fileName: encoded.fileName,
    mimeType: encoded.mimeType,
    base64Data: encoded.base64Data,
    createdAt: serverTimestamp()
  });

  return `b64doc:${docRef.id}`;
}

export async function resolveProtectedFileUrl(storageOrDocPath) {
  if (!storageOrDocPath) return null;
  if (storageOrDocPath.startsWith("data:")) {
    return storageOrDocPath;
  }
  if (storageOrDocPath.startsWith("b64doc:")) {
    const docId = storageOrDocPath.replace("b64doc:", "").trim();
    const snap = await getDoc(doc(db, "encodedDocuments", docId));
    if (!snap.exists()) {
      throw new Error("Encoded document not found in Firestore.");
    }
    return snap.data().base64Data;
  }
  return convertGoogleDriveToDirectDownload(storageOrDocPath);
}
