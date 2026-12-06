/**
 * FILE PATH: assets/js/services/user-service.js
 * Cloud Firestore User Profile Service
 * Stores student profiles under users/{uid} including Arabic Name, Father's Name, and activeSessionId.
 */
import {
  doc,
  getDoc,
  setDoc,
  updateDoc,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";
import { db } from "../firebase.js";
import { getLocalSessionId } from "./storage-service.js";

function sanitizeText(value) {
  return String(value || "").trim();
}

export async function createOrEnsureStudentProfile(uid, profileInput = {}) {
  if (!uid) {
    throw new Error("MISSING_UID");
  }

  const userRef = doc(db, "users", uid);
  const existingSnap = await getDoc(userRef);

  if (existingSnap.exists()) {
    await updateDoc(userRef, {
      updatedAt: serverTimestamp()
    });
    return {
      created: false,
      profile: { id: existingSnap.id, ...existingSnap.data() }
    };
  }

  const cleanEmail = sanitizeText(profileInput.email).toLowerCase();
  const cleanName = sanitizeText(profileInput.fullName);
  const cleanArabicName = sanitizeText(profileInput.arabicName);
  const cleanFatherName = sanitizeText(profileInput.fatherName);
  const cleanMobile = sanitizeText(profileInput.mobile);
  const cleanPlace = sanitizeText(profileInput.place);
  const preferredLanguage = profileInput.preferredLanguage === "English" ? "English" : "Malayalam";

  const newProfile = {
    uid,
    fullName: cleanName,
    arabicName: cleanArabicName,
    fatherName: cleanFatherName,
    email: cleanEmail,
    mobile: cleanMobile,
    place: cleanPlace,
    preferredLanguage,
    role: "student",
    accountStatus: profileInput.emailVerified ? "active" : "pending_verification",
    activeSessionId: getLocalSessionId(),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  };

  await setDoc(userRef, newProfile);

  return {
    created: true,
    profile: { id: uid, ...newProfile }
  };
}

export async function getUserProfile(uid) {
  if (!uid) return null;
  const userRef = doc(db, "users", uid);
  const snap = await getDoc(userRef);
  if (!snap.exists()) return null;
  return { id: snap.id, ...snap.data() };
}
