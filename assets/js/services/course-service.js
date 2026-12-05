/**
 * Cloud Firestore Course Service
 * Fetches only published courses for public catalogue views.
 */
import { collection, query, where, getDocs } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";
import { db } from "../firebase.js";

export async function fetchPublishedCourses(maxLimit = 6) {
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

  // Sort client-side by createdAt descending to avoid requiring composite index immediately
  courses.sort((a, b) => {
    const tA = a.createdAt?.toMillis ? a.createdAt.toMillis() : 0;
    const tB = b.createdAt?.toMillis ? b.createdAt.toMillis() : 0;
    return tB - tA;
  });

  return maxLimit ? courses.slice(0, maxLimit) : courses;
}
