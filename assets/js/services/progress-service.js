/**
 * Learning Progress, Certificates & Announcements Service
 */
import {
  collection,
  doc,
  setDoc,
  getDocs,
  query,
  where,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";
import { db } from "../firebase.js";

export async function fetchCourseProgress(studentUid, courseId) {
  if (!studentUid || !courseId) return [];
  const q = query(
    collection(db, "progress"),
    where("studentUid", "==", studentUid),
    where("courseId", "==", courseId)
  );
  const snap = await getDocs(q);
  const items = [];
  snap.forEach((d) => items.push({ id: d.id, ...d.data() }));
  return items;
}

export async function fetchAllStudentProgress(studentUid) {
  if (!studentUid) return [];
  const q = query(
    collection(db, "progress"),
    where("studentUid", "==", studentUid)
  );
  const snap = await getDocs(q);
  const items = [];
  snap.forEach((d) => items.push({ id: d.id, ...d.data() }));
  return items;
}

export async function markLessonProgress({
  studentUid,
  courseId,
  lessonId,
  completed = true,
  lastPosition = 0
}) {
  if (!studentUid || !courseId || !lessonId) {
    throw new Error("Missing required progress identifiers.");
  }
  const progressId = `${studentUid}_${lessonId}`;
  const ref = doc(db, "progress", progressId);
  await setDoc(
    ref,
    {
      studentUid,
      courseId,
      lessonId,
      completed: Boolean(completed),
      lastPosition: Math.max(0, Math.floor(Number(lastPosition) || 0)),
      updatedAt: serverTimestamp()
    },
    { merge: true }
  );
}

export async function fetchStudentCertificates(studentUid) {
  if (!studentUid) return [];
  const q = query(
    collection(db, "certificates"),
    where("studentUid", "==", studentUid)
  );
  const snap = await getDocs(q);
  const list = [];
  snap.forEach((d) => list.push({ certificateId: d.id, ...d.data() }));
  return list;
}

export async function fetchPublishedAnnouncements() {
  const q = query(
    collection(db, "announcements"),
    where("published", "==", true)
  );
  const snap = await getDocs(q);
  const list = [];
  snap.forEach((d) => list.push({ announcementId: d.id, ...d.data() }));
  list.sort((a, b) => {
    const tA = a.publishedAt?.toMillis ? a.publishedAt.toMillis() : 0;
    const tB = b.publishedAt?.toMillis ? b.publishedAt.toMillis() : 0;
    return tB - tA;
  });
  return list;
}
