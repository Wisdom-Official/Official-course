/**
 * FILE PATH: assets/js/services/admin-service.js
 * Admin Portal Service Layer
 * Supports 5-set Lesson Quizzes, 5-set Course Final Exams (80% pass),
 * ImgBB Course Thumbnail URLs, Base64 Firestore document storage, Student Progress monitoring, and Certificate management.
 */
import {
  collection,
  doc,
  addDoc,
  setDoc,
  getDoc,
  getDocs,
  updateDoc,
  writeBatch,
  query,
  orderBy,
  limit,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";
import { db } from "../firebase.js";
import { uploadLessonBase64Material } from "./storage-service.js";

export async function verifyAdminAccess(user) {
  if (!user) return { isAdmin: false, reason: "Not signed in." };

  const tokenResult = await user.getIdTokenResult(true);
  const hasAdminClaim = tokenResult?.claims?.admin === true;

  const userSnap = await getDoc(doc(db, "users", user.uid));
  const profile = userSnap.exists() ? userSnap.data() : null;
  const hasAdminRole = profile?.role === "admin" && profile?.accountStatus !== "suspended" && profile?.accountStatus !== "disabled";

  if (hasAdminClaim || hasAdminRole) {
    return { isAdmin: true, profile, hasAdminClaim };
  }

  return {
    isAdmin: false,
    reason: "This account does not have administrator privileges."
  };
}

export async function writeAuditLog({
  actorUid,
  action,
  targetCollection,
  targetId,
  previousState = "",
  newState = ""
}) {
  try {
    await addDoc(collection(db, "auditLogs"), {
      actorUid: actorUid || "unknown",
      action,
      targetCollection,
      targetId,
      previousState,
      newState,
      timestamp: serverTimestamp()
    });
  } catch (err) {
    console.warn("Audit log write notice:", err);
  }
}

export async function fetchAllUsers() {
  const snap = await getDocs(collection(db, "users"));
  const list = [];
  snap.forEach((d) => list.push({ id: d.id, ...d.data() }));
  return list;
}

export async function updateStudentAccountStatus(adminUid, targetUid, newStatus, oldStatus) {
  await updateDoc(doc(db, "users", targetUid), {
    accountStatus: newStatus,
    updatedAt: serverTimestamp()
  });
  await writeAuditLog({
    actorUid: adminUid,
    action: "UPDATE_ACCOUNT_STATUS",
    targetCollection: "users",
    targetId: targetUid,
    previousState: oldStatus,
    newState: newStatus
  });
}

export async function fetchAllAdminCourses() {
  const snap = await getDocs(collection(db, "courses"));
  const list = [];
  snap.forEach((d) => list.push({ courseId: d.id, ...d.data() }));
  return list;
}

export async function fetchAllAdminLessons() {
  const snap = await getDocs(collection(db, "lessons"));
  const list = [];
  snap.forEach((d) => list.push({ lessonId: d.id, ...d.data() }));
  return list;
}

export async function fetchAllAdminProgressAndExams() {
  const [progSnap, examSnap] = await Promise.all([
    getDocs(collection(db, "progress")),
    getDocs(collection(db, "examResults"))
  ]);
  const progress = [];
  progSnap.forEach((d) => progress.push({ id: d.id, ...d.data() }));

  const examResults = [];
  examSnap.forEach((d) => examResults.push({ id: d.id, ...d.data() }));

  return { progress, examResults };
}

export async function fetchAllApplicationsAdmin() {
  const [appsSnap, paysSnap, scholsSnap] = await Promise.all([
    getDocs(collection(db, "applications")),
    getDocs(collection(db, "payments")),
    getDocs(collection(db, "scholarships"))
  ]);

  const applications = [];
  appsSnap.forEach((d) => applications.push({ applicationId: d.id, ...d.data() }));

  const payments = [];
  paysSnap.forEach((d) => payments.push({ paymentId: d.id, ...d.data() }));

  const scholarships = [];
  scholsSnap.forEach((d) => scholarships.push({ scholarshipId: d.id, ...d.data() }));

  applications.sort((a, b) => {
    const tA = a.submittedAt?.toMillis ? a.submittedAt.toMillis() : 0;
    const tB = b.submittedAt?.toMillis ? b.submittedAt.toMillis() : 0;
    return tB - tA;
  });

  return { applications, payments, scholarships };
}

export async function processApplicationDecision({
  adminUid,
  application,
  paymentRecord = null,
  scholarshipRecord = null,
  decision,
  reviewNote = ""
}) {
  const batch = writeBatch(db);
  const appRef = doc(db, "applications", application.applicationId);

  batch.update(appRef, {
    status: decision,
    reviewedAt: serverTimestamp(),
    reviewerUid: adminUid,
    reviewNote: String(reviewNote || "").trim()
  });

  if (application.applicationType === "payment" && paymentRecord) {
    const payRef = doc(db, "payments", paymentRecord.paymentId);
    batch.update(payRef, {
      status: decision === "approved" ? "approved" : decision === "rejected" ? "rejected" : "pending",
      verifiedAt: serverTimestamp(),
      verifiedBy: adminUid
    });
  }

  if (application.applicationType === "scholarship" && scholarshipRecord) {
    const scholRef = doc(db, "scholarships", scholarshipRecord.scholarshipId);
    batch.update(scholRef, {
      status: decision,
      reviewedAt: serverTimestamp(),
      reviewedBy: adminUid,
      reviewNote: String(reviewNote || "").trim()
    });
  }

  if (decision === "approved") {
    const enrollmentId = `${application.studentUid}_${application.courseId}`;
    const enrRef = doc(db, "enrollments", enrollmentId);
    batch.set(enrRef, {
      enrollmentId,
      studentUid: application.studentUid,
      courseId: application.courseId,
      sourceApplicationId: application.applicationId,
      status: "active",
      grantedAt: serverTimestamp(),
      grantedBy: adminUid,
      completedAt: null
    }, { merge: true });
  }

  const auditRef = doc(collection(db, "auditLogs"));
  batch.set(auditRef, {
    actorUid: adminUid,
    action: `APPLICATION_${decision.toUpperCase()}`,
    targetCollection: "applications",
    targetId: application.applicationId,
    previousState: application.status,
    newState: decision,
    timestamp: serverTimestamp()
  });

  await batch.commit();
}

export async function createOrUpdateCourse(adminUid, courseData, existingId = null) {
  const courseRef = existingId ? doc(db, "courses", existingId) : doc(collection(db, "courses"));
  const cleanThumb = String(courseData.thumbnailUrl ?? courseData.imageUrl ?? "").trim();

  const payload = {
    courseId: courseRef.id,
    title: String(courseData.title || "").trim(),
    titleMl: String(courseData.titleMl || "").trim(),
    description: String(courseData.description || "").trim(),
    thumbnailUrl: cleanThumb,
    imageUrl: cleanThumb,
    instructor: String(courseData.instructor || "").trim(),
    language: courseData.language || "Malayalam",
    fee: courseData.fee !== "" && courseData.fee !== null && courseData.fee !== undefined ? Number(courseData.fee) : null,
    scholarshipAvailable: Boolean(courseData.scholarshipAvailable),
    published: Boolean(courseData.published),
    updatedAt: serverTimestamp()
  };

  if (!existingId) {
    payload.createdAt = serverTimestamp();
    await setDoc(courseRef, payload);
  } else {
    await updateDoc(courseRef, payload);
  }

  await writeAuditLog({
    actorUid: adminUid,
    action: existingId ? "UPDATE_COURSE" : "CREATE_COURSE",
    targetCollection: "courses",
    targetId: courseRef.id,
    newState: payload.published ? "published" : "draft"
  });

  return courseRef.id;
}

export async function createModule(adminUid, { courseId, title, description = "", order = 1, published = true }) {
  const modRef = doc(collection(db, "modules"));
  await setDoc(modRef, {
    moduleId: modRef.id,
    courseId,
    title: String(title || "").trim(),
    description: String(description || "").trim(),
    order: Number(order) || 1,
    published: Boolean(published),
    createdAt: serverTimestamp()
  });

  await writeAuditLog({
    actorUid: adminUid,
    action: "CREATE_MODULE",
    targetCollection: "modules",
    targetId: modRef.id,
    newState: courseId
  });
  return modRef.id;
}

export async function uploadLessonPrivatePdf(adminUid, courseId, file) {
  return await uploadLessonBase64Material(adminUid, courseId, file);
}

export async function createLesson(adminUid, lessonInput) {
  const lessonRef = doc(collection(db, "lessons"));
  await setDoc(lessonRef, {
    lessonId: lessonRef.id,
    courseId: lessonInput.courseId,
    moduleId: lessonInput.moduleId,
    title: String(lessonInput.title || "").trim(),
    titleMl: String(lessonInput.titleMl || "").trim(),
    description: String(lessonInput.description || "").trim(),
    videoProvider: String(lessonInput.videoProvider || "youtube").trim(),
    videoAssetId: String(lessonInput.videoAssetId || "").trim(),
    privateMaterialPath: String(lessonInput.privateMaterialPath || "").trim(),
    quizSets: Array.isArray(lessonInput.quizSets) ? lessonInput.quizSets : [],
    order: Number(lessonInput.order) || 1,
    published: Boolean(lessonInput.published),
    createdAt: serverTimestamp()
  });

  await writeAuditLog({
    actorUid: adminUid,
    action: "CREATE_LESSON",
    targetCollection: "lessons",
    targetId: lessonRef.id,
    newState: lessonInput.courseId
  });
  return lessonRef.id;
}

export async function saveLessonQuizSetsAdmin(adminUid, lessonId, quizSets) {
  await updateDoc(doc(db, "lessons", lessonId), {
    quizSets,
    updatedAt: serverTimestamp()
  });
  await writeAuditLog({
    actorUid: adminUid,
    action: "SAVE_LESSON_QUIZ_SETS",
    targetCollection: "lessons",
    targetId: lessonId,
    newState: `${quizSets.length} sets`
  });
}

export async function saveCourseFinalExamSetsAdmin(adminUid, courseId, finalExamSets) {
  await updateDoc(doc(db, "courses", courseId), {
    finalExamSets,
    passingPercentage: 80,
    updatedAt: serverTimestamp()
  });
  await writeAuditLog({
    actorUid: adminUid,
    action: "SAVE_COURSE_FINAL_EXAM",
    targetCollection: "courses",
    targetId: courseId,
    newState: `${finalExamSets.length} sets (80% pass)`
  });
}

export async function fetchAllEnrollmentsAdmin() {
  const snap = await getDocs(collection(db, "enrollments"));
  const list = [];
  snap.forEach((d) => list.push({ enrollmentId: d.id, ...d.data() }));
  return list;
}

export async function updateEnrollmentStatusAdmin(adminUid, enrollmentId, newStatus, oldStatus) {
  await updateDoc(doc(db, "enrollments", enrollmentId), {
    status: newStatus,
    updatedAt: serverTimestamp()
  });
  await writeAuditLog({
    actorUid: adminUid,
    action: "UPDATE_ENROLLMENT_STATUS",
    targetCollection: "enrollments",
    targetId: enrollmentId,
    previousState: oldStatus,
    newState: newStatus
  });
}

export async function publishAnnouncementAdmin(adminUid, { title, body, courseId = "ALL" }) {
  const annRef = doc(collection(db, "announcements"));
  await setDoc(annRef, {
    announcementId: annRef.id,
    courseId,
    title: String(title || "").trim(),
    body: String(body || "").trim(),
    published: true,
    publishedAt: serverTimestamp(),
    createdBy: adminUid
  });
  await writeAuditLog({
    actorUid: adminUid,
    action: "PUBLISH_ANNOUNCEMENT",
    targetCollection: "announcements",
    targetId: annRef.id
  });
}

export async function fetchAllCertificatesAdmin() {
  const snap = await getDocs(collection(db, "certificates"));
  const list = [];
  snap.forEach((d) => list.push({ certificateId: d.id, ...d.data() }));
  list.sort((a, b) => {
    const tA = a.issuedAt?.toMillis ? a.issuedAt.toMillis() : 0;
    const tB = b.issuedAt?.toMillis ? b.issuedAt.toMillis() : 0;
    return tB - tA;
  });
  return list;
}

export async function issueCertificateAdmin(adminUid, { studentUid, studentName = "", courseId, courseTitle = "", driveLink = "" }) {
  const code = `CERT-${Math.random().toString(36).substring(2, 6).toUpperCase()}-${Date.now().toString(36).toUpperCase()}`;
  const certRef = doc(collection(db, "certificates"));
  await setDoc(certRef, {
    certificateId: certRef.id,
    studentUid,
    studentName: String(studentName || "").trim(),
    courseId,
    courseTitle: String(courseTitle || "").trim(),
    driveLink: String(driveLink || "").trim(),
    verificationCode: code,
    status: "issued",
    issuedBy: adminUid,
    issuedAt: serverTimestamp()
  });
  await writeAuditLog({
    actorUid: adminUid,
    action: "ISSUE_CERTIFICATE",
    targetCollection: "certificates",
    targetId: certRef.id,
    newState: code
  });
  return code;
}

export async function updateCertificateDriveLinkAdmin(adminUid, certificateId, driveLink) {
  const cleanLink = String(driveLink || "").trim();
  await updateDoc(doc(db, "certificates", certificateId), {
    driveLink: cleanLink,
    updatedAt: serverTimestamp()
  });
  await writeAuditLog({
    actorUid: adminUid,
    action: "UPDATE_CERTIFICATE_DRIVE_LINK",
    targetCollection: "certificates",
    targetId: certificateId,
    newState: cleanLink ? "LINK_ATTACHED" : "LINK_CLEARED"
  });
}

export async function fetchAuditLogsAdmin(maxRows = 50) {
  const q = query(collection(db, "auditLogs"), orderBy("timestamp", "desc"), limit(maxRows));
  const snap = await getDocs(q);
  const logs = [];
  snap.forEach((d) => logs.push({ logId: d.id, ...d.data() }));
  return logs;
}

export async function savePlatformSettingsAdmin(adminUid, settingsData) {
  await setDoc(doc(db, "settings", "platform"), {
    upiId: String(settingsData.upiId || "").trim(),
    upiName: String(settingsData.upiName || "").trim(),
    scholarshipNotice: String(settingsData.scholarshipNotice || "").trim(),
    updatedBy: adminUid,
    updatedAt: serverTimestamp()
  }, { merge: true });

  await writeAuditLog({
    actorUid: adminUid,
    action: "UPDATE_PLATFORM_SETTINGS",
    targetCollection: "settings",
    targetId: "platform"
  });
}
