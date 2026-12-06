/**
 * Cloud Firestore Course Service
 * Fetches only published courses, modules, and public lesson outlines
 * using single-field queries so no manual composite indexes are required.
 */
import {
  collection,
  doc,
  getDoc,
  query,
  where,
  getDocs
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";
import { db } from "../firebase.js";

export async function fetchPublishedCourses(maxLimit = null) {
  const coursesRef = collection(db, "courses");
  const q = query(coursesRef, where("published", "==", true));
  const snapshot = await getDocs(q);

  const courses = [];
  snapshot.forEach((docSnap) => {
    courses.push({
      courseId: docSnap.id,
      ...docSnap.data()
    });
  });

  courses.sort((a, b) => {
    const tA = a.createdAt?.toMillis ? a.createdAt.toMillis() : 0;
    const tB = b.createdAt?.toMillis ? b.createdAt.toMillis() : 0;
    return tB - tA;
  });

  return maxLimit ? courses.slice(0, maxLimit) : courses;
}

export async function getPublishedCourseById(courseId) {
  if (!courseId) return null;
  const courseRef = doc(db, "courses", courseId);
  const snap = await getDoc(courseRef);
  if (!snap.exists()) return null;

  const data = snap.data();
  if (data.published !== true) return null;

  return {
    courseId: snap.id,
    ...data
  };
}

export async function fetchPublishedModules(courseId) {
  if (!courseId) return [];
  const modulesRef = collection(db, "modules");
  const q = query(modulesRef, where("courseId", "==", courseId));
  const snapshot = await getDocs(q);
  const modules = [];
  snapshot.forEach((docSnap) => {
    const d = docSnap.data();
    if (d.published === true) {
      modules.push({
        moduleId: docSnap.id,
        ...d
      });
    }
  });

  modules.sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));
  return modules;
}

/**
 * Fetches lesson metadata (titles & order only) for public syllabus preview.
 */
export async function fetchPublicSyllabusLessons(courseId) {
  if (!courseId) return [];
  const lessonsRef = collection(db, "lessons");
  const q = query(lessonsRef, where("courseId", "==", courseId));
  const snapshot = await getDocs(q);
  const lessons = [];
  snapshot.forEach((docSnap) => {
    const d = docSnap.data();
    if (d.published === true) {
      lessons.push({
        lessonId: docSnap.id,
        moduleId: d.moduleId || "",
        courseId: d.courseId || "",
        title: d.title || "",
        titleMl: d.titleMl || "",
        order: Number(d.order) || 0
      });
    }
  });

  lessons.sort((a, b) => a.order - b.order);
  return lessons;
}
