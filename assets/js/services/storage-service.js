/**
 * FILE PATH: assets/js/services/storage-service.js
 * Base64 Encoding & Firestore Document Service + Single-Device Session Enforcement
 * Replaces external Firebase Storage with direct Base64 encoding stored in Cloud Firestore.
 */
import {
  collection,
  doc,
  addDoc,
  getDoc,
  updateDoc,
  onSnapshot,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";
import { signOut } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import { auth, db } from "../firebase.js";

const ALLOWED_TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf"];
const MAX_RAW_SIZE_BYTES = 2 * 1024 * 1024; // 2 MB raw before compression/encoding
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
 */
export async function claimSingleDeviceSession(uid) {
  if (!uid) return null;
  const sessionId = `SES_${Date.now()}_${Math.random().toString(36).substring(2, 12)}`;
  localStorage.setItem(SESSION_KEY, sessionId);

  try {
    await updateDoc(doc(db, "users", uid), {
      activeSessionId: sessionId,
      lastLoginAt: serverTimestamp()
    });
  } catch (err) {
    console.warn("Session claim update notice:", err);
  }
  return sessionId;
}

/**
 * Real-time listener that immediately signs out the current browser
 * if another device logs into the same account and overwrites activeSessionId.
 */
export function enforceSingleDeviceSession(uid, onForcedLogout = null) {
  if (!uid) return () => {};
  const localSid = getLocalSessionId();

  return onSnapshot(doc(db, "users", uid), async (snap) => {
    if (!snap.exists()) return;
    const data = snap.data();
    if (data.activeSessionId && data.activeSessionId !== localSid) {
      await signOut(auth);
      localStorage.removeItem(SESSION_KEY);
      if (typeof onForcedLogout === "function") {
        onForcedLogout();
      } else {
        alert("Your account was signed in on another device. Only one active device is permitted at a time, so you have been logged out here.");
        window.location.href = "../auth/login.html?reason=concurrent_device";
      }
    }
  });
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

  // Compress images via HTML5 Canvas so Base64 stays lightweight (< 350 KB)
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

  // For PDFs (must be < 650 KB raw so Base64 stays under 900 KB)
  if (file.size > 650 * 1024) {
    throw new Error("PDF documents must be under 650 KB for Base64 Firestore storage (or upload as a JPG/PNG photo).");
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

/**
 * Encodes a scholarship supporting document into Base64 and stores it in Firestore `encodedDocuments`.
 * Returns the Firestore document reference string (`b64doc:{docId}`).
 */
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

/**
 * Encodes a lesson PDF/image into Base64 in Firestore `encodedDocuments`.
 */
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

/**
 * Resolves a Base64 Firestore document reference (`b64doc:{id}`) or raw Data URL.
 */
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
  return storageOrDocPath;
}
