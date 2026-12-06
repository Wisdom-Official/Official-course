/**
 * Firestore Application, Payment, Scholarship & Enrollment Service
 * Enforces pending-only creation from student clients; approvals remain server/admin restricted.
 */
import {
  collection,
  doc,
  addDoc,
  getDoc,
  getDocs,
  query,
  where,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";
import { db } from "../firebase.js";

export async function fetchStudentEnrollments(studentUid) {
  if (!studentUid) return [];
  const q = query(
    collection(db, "enrollments"),
    where("studentUid", "==", studentUid)
  );
  const snap = await getDocs(q);
  const list = [];
  snap.forEach((d) => list.push({ enrollmentId: d.id, ...d.data() }));
  return list;
}

export async function getActiveEnrollmentForCourse(studentUid, courseId) {
  if (!studentUid || !courseId) return null;
  const q = query(
    collection(db, "enrollments"),
    where("studentUid", "==", studentUid),
    where("courseId", "==", courseId),
    where("status", "in", ["active", "completed"])
  );
  const snap = await getDocs(q);
  if (snap.empty) return null;
  const first = snap.docs[0];
  return { enrollmentId: first.id, ...first.data() };
}

export async function fetchStudentApplications(studentUid) {
  if (!studentUid) return [];
  const q = query(
    collection(db, "applications"),
    where("studentUid", "==", studentUid)
  );
  const snap = await getDocs(q);
  const list = [];
  snap.forEach((d) => list.push({ applicationId: d.id, ...d.data() }));
  list.sort((a, b) => {
    const tA = a.submittedAt?.toMillis ? a.submittedAt.toMillis() : 0;
    const tB = b.submittedAt?.toMillis ? b.submittedAt.toMillis() : 0;
    return tB - tA;
  });
  return list;
}

export async function fetchStudentPayments(studentUid) {
  if (!studentUid) return [];
  const q = query(
    collection(db, "payments"),
    where("studentUid", "==", studentUid)
  );
  const snap = await getDocs(q);
  const list = [];
  snap.forEach((d) => list.push({ paymentId: d.id, ...d.data() }));
  return list;
}

export async function fetchStudentScholarships(studentUid) {
  if (!studentUid) return [];
  const q = query(
    collection(db, "scholarships"),
    where("studentUid", "==", studentUid)
  );
  const snap = await getDocs(q);
  const list = [];
  snap.forEach((d) => list.push({ scholarshipId: d.id, ...d.data() }));
  return list;
}

/**
 * Checks if the student already has a pending/approved application or active enrollment for a course.
 */
export async function checkExistingCourseApplication(studentUid, courseId) {
  const existingEnrollment = await getActiveEnrollmentForCourse(studentUid, courseId);
  if (existingEnrollment) {
    return { blocked: true, reason: "You already have an active or completed enrollment for this course." };
  }

  const apps = await fetchStudentApplications(studentUid);
  const activeApp = apps.find(
    (a) => a.courseId === courseId && ["pending", "under_review", "approved", "more_info_required"].includes(a.status)
  );
  if (activeApp) {
    return {
      blocked: true,
      reason: `You already have an application (${activeApp.status.replace(/_/g, " ")}) for this course.`
    };
  }
  return { blocked: false };
}

/**
 * Path A: Submit UPI Payment Application (status strictly "pending")
 */
export async function submitPaymentApplication({
  studentUid,
  courseId,
  amount,
  upiReference,
  transactionDate
}) {
  const check = await checkExistingCourseApplication(studentUid, courseId);
  if (check.blocked) {
    throw new Error(check.reason);
  }

  const cleanRef = String(upiReference || "").trim();
  if (!cleanRef || cleanRef.length < 6) {
    throw new Error("Please enter a valid UPI transaction reference number.");
  }

  const numericAmount = Number(amount);
  if (Number.isNaN(numericAmount) || numericAmount <= 0) {
    throw new Error("Please enter a valid paid amount.");
  }

  const appDoc = await addDoc(collection(db, "applications"), {
    studentUid,
    courseId,
    applicationType: "payment",
    status: "pending",
    submittedAt: serverTimestamp(),
    reviewedAt: null,
    reviewerUid: null,
    reviewNote: ""
  });

  const payDoc = await addDoc(collection(db, "payments"), {
    applicationId: appDoc.id,
    studentUid,
    courseId,
    amount: numericAmount,
    currency: "INR",
    upiReference: cleanRef,
    transactionDate: String(transactionDate || "").trim(),
    status: "pending",
    submittedAt: serverTimestamp(),
    verifiedAt: null,
    verifiedBy: null
  });

  return { applicationId: appDoc.id, paymentId: payDoc.id };
}

/**
 * Path B: Submit Scholarship Application with Private Document Paths (status strictly "pending")
 */
export async function submitScholarshipApplication({
  studentUid,
  courseId,
  statement,
  documentPaths
}) {
  const check = await checkExistingCourseApplication(studentUid, courseId);
  if (check.blocked) {
    throw new Error(check.reason);
  }

  if (!Array.isArray(documentPaths) || documentPaths.length === 0) {
    throw new Error("Please upload at least one supporting document for scholarship review.");
  }

  const appDoc = await addDoc(collection(db, "applications"), {
    studentUid,
    courseId,
    applicationType: "scholarship",
    status: "pending",
    submittedAt: serverTimestamp(),
    reviewedAt: null,
    reviewerUid: null,
    reviewNote: ""
  });

  const scholDoc = await addDoc(collection(db, "scholarships"), {
    applicationId: appDoc.id,
    studentUid,
    courseId,
    statement: String(statement || "").trim(),
    documentPaths,
    status: "pending",
    submittedAt: serverTimestamp(),
    reviewedAt: null,
    reviewedBy: null,
    reviewNote: ""
  });

  return { applicationId: appDoc.id, scholarshipId: scholDoc.id };
}

export async function getPlatformPublicSettings() {
  try {
    const snap = await getDoc(doc(db, "settings", "platform"));
    if (!snap.exists()) return null;
    return snap.data();
  } catch (e) {
    return null;
  }
        }
