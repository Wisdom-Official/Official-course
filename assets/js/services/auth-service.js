/**
 * FILE PATH: assets/js/services/auth-service.js
 * Firebase Authentication Service
 * Fixes re-login after logout by clearing activeSessionId cleanly on sign-out and awaiting session claim before redirect.
 */
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  signOut,
  onAuthStateChanged,
  updateProfile
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import { doc, updateDoc } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";
import { auth, db } from "../firebase.js";
import { createOrEnsureStudentProfile, getUserProfile } from "./user-service.js";
import { claimSingleDeviceSession } from "./storage-service.js";

export function mapAuthError(err) {
  const code = err?.code || "";
  switch (code) {
    case "auth/email-already-in-use":
      return "An account with this email address already exists. Please sign in or use Forgot Password.";
    case "auth/invalid-email":
      return "Please enter a valid email address.";
    case "auth/weak-password":
      return "Password should be at least 6 characters long.";
    case "auth/invalid-credential":
    case "auth/user-not-found":
    case "auth/wrong-password":
      return "Invalid email or password. Please check your credentials and try again.";
    case "auth/too-many-requests":
      return "Too many unsuccessful attempts. Please wait a moment and try again.";
    case "auth/network-request-failed":
      return "Network error occurred. Please check your internet connection and try again.";
    case "auth/user-disabled":
      return "This account has been disabled. Please contact academy support.";
    case "permission-denied":
      return "Database permission denied while saving profile. Please verify Firestore rules.";
    default:
      return err?.message || "An unexpected authentication error occurred.";
  }
}

export async function registerStudentAccount(formData) {
  const {
    fullName,
    arabicName = "",
    fatherName = "",
    email,
    mobile,
    password,
    place = "",
    preferredLanguage = "Malayalam"
  } = formData;

  const credential = await createUserWithEmailAndPassword(auth, email.trim(), password);
  const user = credential.user;

  try {
    await updateProfile(user, { displayName: fullName.trim() });
  } catch (profileMetaErr) {
    console.warn("Could not set Auth displayName:", profileMetaErr);
  }

  let verificationSent = false;
  try {
    await sendEmailVerification(user);
    verificationSent = true;
  } catch (verifyErr) {
    console.warn("Verification email dispatch notice:", verifyErr);
  }

  try {
    const profileResult = await createOrEnsureStudentProfile(user.uid, {
      fullName,
      arabicName,
      fatherName,
      email,
      mobile,
      place,
      preferredLanguage,
      emailVerified: user.emailVerified
    });

    await claimSingleDeviceSession(user.uid);

    return {
      user,
      profile: profileResult.profile,
      profileCreated: true,
      verificationSent
    };
  } catch (firestoreErr) {
    return {
      user,
      profile: null,
      profileCreated: false,
      profileError: firestoreErr,
      verificationSent
    };
  }
}

export async function loginStudentAccount(email, password) {
  const credential = await signInWithEmailAndPassword(auth, email.trim(), password);
  const user = credential.user;

  // Claim this device BEFORE any listener checks activeSessionId
  await claimSingleDeviceSession(user.uid);

  let profile = null;
  try {
    profile = await getUserProfile(user.uid);
  } catch (e) {
    console.warn("Could not fetch user profile immediately after sign-in:", e);
  }
  return { user, profile };
}

export async function resendVerificationEmail(user) {
  if (!user) throw new Error("NO_ACTIVE_USER");
  await sendEmailVerification(user);
}

export async function refreshCurrentUser(user) {
  if (!user) return null;
  await user.reload();
  return auth.currentUser;
}

export async function sendPasswordReset(email) {
  await sendPasswordResetEmail(auth, email.trim());
}

export async function logoutAccount() {
  const currentUser = auth.currentUser;
  if (currentUser) {
    try {
      await updateDoc(doc(db, "users", currentUser.uid), {
        activeSessionId: ""
      });
    } catch (e) {
      // Ignore if offline or rule prevents
    }
  }
  localStorage.removeItem("ila_device_session_id");
  await signOut(auth);
}

export function observeAuthState(callback) {
  return onAuthStateChanged(auth, callback);
}
