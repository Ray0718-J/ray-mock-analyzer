// firebase-config.js
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

// 본인의 Firebase 프로젝트 설정값으로 교체하세요
const firebaseConfig = {
  apiKey: "AIzaSyAARtVWucEwwUE5aa8yViwduLSecPak_CI",
  authDomain: "ray-mock-analyzer.firebaseapp.com",
  projectId: "ray-mock-analyzer",
  storageBucket: "ray-mock-analyzer.firebasestorage.app",
  messagingSenderId: "1043112503087",
  appId: "1:1043112503087:web:2f00cfee4e81a4e00ba3da"
};

// 관리자 모드 접속 비밀번호 (원하는 비밀번호로 변경)
export const ADMIN_PASSWORD = "ray" + "1234"; 

let db = null;
try {
  if (firebaseConfig.apiKey !== "YOUR_API_KEY") {
    const app = initializeApp(firebaseConfig);
    db = getFirestore(app);
  }
} catch (error) {
  console.warn("Firebase 미연동 상태: 로컬 임시 저장 모드로 동작합니다.", error);
}

export { db };