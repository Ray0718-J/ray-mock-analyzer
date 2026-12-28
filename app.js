// app.js
import { db, ADMIN_PASSWORD } from "./firebase-config.js";
import {
  collection, addDoc, getDocs, deleteDoc, updateDoc, doc, query, orderBy, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

// 수능/모의고사 표준 문항 유형 매핑 (1~45번)
function getQuestionType(num) {
  if (num <= 17) return "듣기/말하기";
  if (num >= 18 && num <= 24) return "대의파악(목적·주제·제목)";
  if (num >= 25 && num <= 28) return "내용일치/실용문";
  if (num === 29) return "어법";
  if (num === 30) return "어휘";
  if (num >= 31 && num <= 34) return "빈칸추론";
  if (num === 35) return "무관한 문장";
  if (num >= 36 && num <= 37) return "글의 순서";
  if (num >= 38 && num <= 39) return "문장 삽입";
  if (num === 40) return "요약문 완성";
  return "장문독해(41~45)";
}

// 기본 내장 시험지 데이터
const DEFAULT_EXAMS = [
  {
    id: "default-2026-06",
    title: "2026학년도 6월 모의평가 영어 영역 (기본 샘플)",
    answers: [
      3,4,1,2,5, 3,2,4,1,5, 2,3,4,1,2, 5,3, 1,2,4, 5,3,2,1,4, 3,5,4,2,3,
      1,4,2,5,3, 2,4,5,3,1, 2,4,3,5,1
    ],
    threePoints: [3, 12, 16, 21, 29, 32, 33, 34, 37, 39]
  }
];

let exams = [...DEFAULT_EXAMS];
let userAnswers = Array(45).fill(null);
let activeQuestion = 1;
let chartInstance = null;
let trendChartInstance = null;
let cachedSubmissions = [];
let customQuestions = []; // 직접 선택된 문항 번호 배열

// DOM 요소 참조
const omrGrid = document.getElementById("omr-grid");
const examSelect = document.getElementById("exam-select");
const modeSelect = document.getElementById("mode-select");
const progressBadge = document.getElementById("marking-progress");

// 초기화 실행
async function init() {
  await loadCustomExams();
  renderExamSelect();
  renderOMR();
  bindEvents();
}

// Firestore에서 커스텀 시험지 불러오기
async function loadCustomExams() {
  if (!db) return;
  try {
    const snap = await getDocs(collection(db, "mock_exams"));
    snap.forEach((d) => {
      exams.push({ id: d.id, docId: d.id, ...d.data() });
    });
  } catch (e) {
    console.warn("시험지 로드 실패:", e);
  }
}

function renderExamSelect() {
  examSelect.innerHTML = exams
    .map((ex, idx) => `<option value="${idx}">${ex.title}</option>`)
    .join("");
}
// 문자열(예: "18-24, 29, 31-34")을 정렬된 문항 번호 배열로 변환
function parseCustomQuestions(str) {
  const result = new Set();
  str.split(",").forEach((part) => {
    const trimmed = part.trim();
    if (!trimmed) return;
    if (trimmed.includes("-")) {
      const [s, e] = trimmed.split("-").map((n) => Number(n.trim()));
      if (!isNaN(s) && !isNaN(e)) {
        const start = Math.max(1, Math.min(s, e));
        const end = Math.min(45, Math.max(s, e));
        for (let i = start; i <= end; i++) result.add(i);
      }
    } else {
      const num = Number(trimmed);
      if (!isNaN(num) && num >= 1 && num <= 45) result.add(num);
    }
  });
  return Array.from(result).sort((a, b) => a - b);
}

// 현재 모드에서 활성화할 문항 번호 배열 반환
function getTargetQuestions() {
  if (modeSelect.value === "reading") {
    return Array.from({ length: 28 }, (_, i) => i + 18);
  }
  if (modeSelect.value === "custom") {
    return customQuestions;
  }
  return Array.from({ length: 45 }, (_, i) => i + 1);
}
// OMR 5열 그리드 렌더링
function renderOMR() {
  omrGrid.innerHTML = "";
  const targetQs = getTargetQuestions();
  const targetSet = new Set(targetQs);

  for (let col = 0; col < 5; col++) {
    const colDiv = document.createElement("div");
    colDiv.className = "border border-slate-200 rounded-xl p-3 space-y-1.5 bg-slate-50/50";

    for (let row = 1; row <= 9; row++) {
      const qNum = col * 9 + row;
      const disabled = !targetSet.has(qNum);
      const rowDiv = document.createElement("div");
      rowDiv.className = `omr-row flex items-center justify-between px-2 py-1 ${
        qNum === activeQuestion && !disabled ? "active-row" : ""
      } ${disabled ? "opacity-25 pointer-events-none" : ""}`;
      rowDiv.dataset.q = qNum;

      const numLabel = document.createElement("span");
      numLabel.className = "text-xs font-extrabold text-slate-600 w-7";
      numLabel.textContent = `${qNum}번`;

      const bubblesDiv = document.createElement("div");
      bubblesDiv.className = "flex gap-1";

      for (let choice = 1; choice <= 5; choice++) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `omr-bubble ${userAnswers[qNum - 1] === choice ? "selected" : ""}`;
        btn.textContent = choice;
        btn.onclick = () => selectAnswer(qNum, choice);
        bubblesDiv.appendChild(btn);
      }

      rowDiv.appendChild(numLabel);
      rowDiv.appendChild(bubblesDiv);
      colDiv.appendChild(rowDiv);
    }
    omrGrid.appendChild(colDiv);
  }
  updateProgress();
}

function selectAnswer(qNum, choice) {
  userAnswers[qNum - 1] = choice;
  const targetQs = getTargetQuestions();
  const curIdx = targetQs.indexOf(qNum);
  // 선택한 문항 중 다음 문항으로 자동 이동
  if (curIdx !== -1 && curIdx < targetQs.length - 1) {
    activeQuestion = targetQs[curIdx + 1];
  }
  renderOMR();
}

function updateProgress() {
  const targetQs = getTargetQuestions();
  const filled = targetQs.filter((q) => userAnswers[q - 1] !== null).length;
  progressBadge.textContent = `${filled} / ${targetQs.length} 문항 입력됨`;
}

// 채점 및 성적 분석 실행
async function gradeAndGenerateReport() {


  const studentName = document.getElementById("student-name").value.trim() || "미입력 학생";
  const studentSchool = document.getElementById("student-school").value.trim() || "고등부";
  const exam = exams[Number(examSelect.value)];
  const targetQs = getTargetQuestions();
  if (targetQs.length === 0) {
    alert("선택된 문항이 없습니다. 문항 번호를 입력하고 [적용]을 눌러주세요.");
    return;
  }

  let rawScore = 0;
  let maxScore = 0;
  let pt2Correct = 0, pt2Total = 0;
  let pt3Correct = 0, pt3Total = 0;

  const typeStats = {};
  const wrongList = [];

  for (const q of targetQs) {
    const idx = q - 1;
    const is3Pt = exam.threePoints.includes(q);
    const pt = is3Pt ? 3 : 2;
    const type = getQuestionType(q);
    const correctAns = exam.answers[idx];
    const studentAns = userAnswers[idx];
    const isCorrect = studentAns === correctAns;

    maxScore += pt;
    if (!typeStats[type]) typeStats[type] = { correct: 0, total: 0 };
    typeStats[type].total += 1;

    if (is3Pt) pt3Total++; else pt2Total++;

    if (isCorrect) {
      rawScore += pt;
      typeStats[type].correct += 1;
      if (is3Pt) pt3Correct++; else pt2Correct++;
    } else {
      // (기존 코드) 오답일 때 if (studentAns !== correctAns) { ... } 내부
    const analysisObj = exam.distractorAnalysis?.[String(q)]?.weaknesses?.[String(studentAns)];

  
      wrongList.push({
        qNum: q,
        type,
        pt,
        studentAns: studentAns || "미표기",
        correctAns,
        tip: analysisObj
        ? `[${analysisObj.tag}] ${analysisObj.desc}`
        : getDiagnosticTip(type),
      });
    }
  }

  const convScore = Math.round((rawScore / maxScore) * 100);
  const estGrade = getEstimatedGrade(convScore);
  const pt2Acc = pt2Total ? Math.round((pt2Correct / pt2Total) * 100) : 0;
  const pt3Acc = pt3Total ? Math.round((pt3Correct / pt3Total) * 100) : 0;

  // 유형별 정답률 계산 및 취약 유형 도출
  const typeLabels = Object.keys(typeStats);
  const typeAccuracies = typeLabels.map((t) =>
    Math.round((typeStats[t].correct / typeStats[t].total) * 100)
  );

  const sortedWeak = typeLabels
    .map((t, i) => ({ type: t, acc: typeAccuracies[i] }))
    .sort((a, b) => a.acc - b.acc);

  const weakTopText = sortedWeak[0] ? `${sortedWeak[0].type} (${sortedWeak[0].acc}%)` : "없음";

  const reportData = {
    studentName,
    studentSchool,
    examTitle: exam.title,
    mode:
      modeSelect.value === "reading"
        ? "독해(18~45)"
        : modeSelect.value === "custom"
        ? `선택(${targetQs.length}문항)`
        : "전체(1~45)",
    rawScore,
    maxScore,
    convScore,
    estGrade,
    pt2Acc,
    pt3Acc,
    weakTopText,
    typeLabels,
    typeAccuracies,
    wrongList,
    comment: generateAutoComment(studentName, convScore, estGrade, sortedWeak, pt3Acc),
    createdAtText: new Date().toLocaleString("ko-KR")
  };

  renderReportUI(reportData);
  await saveSubmissionToDB(reportData);
}

function getEstimatedGrade(score) {
  if (score >= 90) return 1;
  if (score >= 80) return 2;
  if (score >= 70) return 3;
  if (score >= 60) return 4;
  if (score >= 50) return 5;
  if (score >= 40) return 6;
  return 7;
}

function getDiagnosticTip(type) {
  const tips = {
    "듣기/말하기": "핵심 키워드 메모 습관 및 화자 의도 파악 훈련 필요",
    "대의파악(목적·주제·제목)": "첫 문장과 역접(However) 이후 주제문 구조독해 점검",
    "내용일치/실용문": "선지와 본문 일대일 대조 시 세부 조건 누락 주의",
    "어법": "동사/준동사 구분, 관계사절 구조 분석 집중 복습",
    "어휘": "문맥상 반의어 함정 및 글의 논리 흐름 파악 연습",
    "빈칸추론": "빈칸 문장의 타겟 설정 후 지문 내 재진술(Paraphrasing) 단서 찾기",
    "무관한 문장": "1번 선지 앞 주제문 고정 후 중심 소재 이탈 여부 확인",
    "글의 순서": "지시어(this/such), 연결어, 관사(a -> the) 단서 연결 훈련",
    "문장 삽입": "주어진 문장의 논리적 단절 지점 및 지시어 앞뒤 호응 확인",
    "요약문 완성": "요약문 먼저 읽고 본문에서 대응되는 A, B 단서 매칭",
    "장문독해(41~45)": "시간 배분 관리 및 지칭 대상 표시 습관화"
  };
  return tips[type] || "오답 선지 매력도 분석 및 구문 정밀 해석 복습";
}

function generateAutoComment(name, score, grade, sortedWeak, pt3Acc) {
  const weak1 = sortedWeak[0]?.type || "주요 유형";
  const weak2 = sortedWeak[1]?.type || "고난도 유형";
  return `${name} 학생의 이번 모의고사 환산 점수는 ${score}점(예상 ${grade}등급)입니다. ` +
    `데이터 분석 결과 [${weak1}] 및 [${weak2}] 영역에서 집중적인 감점이 발생했습니다. ` +
    `3점 고난도 문항 정답률은 ${pt3Acc}%로, 다음 시험까지 1) 오답 문항의 핵심 구문 직독직해 노트 작성, ` +
    `2) ${weak1} 유형 기출 15문항 집중 풀이 및 근거 문장 밑줄 훈련을 최우선 과제로 진행하겠습니다.`;
}

function renderReportUI(data) {
  const resSec = document.getElementById("result-section");
  resSec.classList.remove("hidden");

  document.getElementById("rep-exam-title").textContent = data.examTitle;
  document.getElementById("rep-student-info").textContent =
    `학생명: ${data.studentName} (${data.studentSchool}) | 응시모드: ${data.mode} | 일시: ${data.createdAtText}`;
  document.getElementById("rep-grade-badge").textContent = `${data.estGrade}등급`;
  document.getElementById("rep-raw-score").textContent = `${data.rawScore} / ${data.maxScore}점`;
  document.getElementById("rep-conv-score").textContent = `${data.convScore}점`;
  document.getElementById("rep-point-acc").textContent = `2점 ${data.pt2Acc}% / 3점 ${data.pt3Acc}%`;
  document.getElementById("rep-weak-top").textContent = data.weakTopText;
  document.getElementById("rep-teacher-comment").textContent = data.comment;

  // 오답 테이블 렌더링
  const tbody = document.getElementById("wrong-table-body");
  if (data.wrongList.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" class="px-4 py-6 text-center font-bold text-blue-700">만점입니다! 틀린 문항이 없습니다 🎉</td></tr>`;
  } else {
    tbody.innerHTML = data.wrongList
      .map(
        (w) => `
      <tr>
        <td class="px-3 py-2 font-bold text-slate-900">${w.qNum}번</td>
        <td class="px-3 py-2 text-slate-700">${w.type}</td>
        <td class="px-3 py-2 font-semibold ${w.pt === 3 ? "text-rose-600" : "text-slate-600"}">${w.pt}점</td>
        <td class="px-3 py-2 font-bold text-rose-600">${w.studentAns}</td>
        <td class="px-3 py-2 font-bold text-blue-700">${w.correctAns}</td>
        <td class="px-3 py-2 text-slate-600">${w.tip}</td>
      </tr>`
      )
      .join("");
  }

  // 차트 렌더링
  const ctx = document.getElementById("type-chart").getContext("2d");
  if (chartInstance) chartInstance.destroy();
  chartInstance = new Chart(ctx, {
    type: "bar",
    data: {
      labels: data.typeLabels,
      datasets: [{
        label: "정답률(%)",
        data: data.typeAccuracies,
        backgroundColor: data.typeAccuracies.map((v) => (v < 60 ? "#e11d48" : "#1d4ed8")),
        borderRadius: 6
      }]
    },
    options: {
    responsive: true,
    maintainAspectRatio: false,
    indexAxis: "y",
    scales: { x: { min: 0, max: 100 } },
    plugins: { legend: { display: false } }
  }
  });

  resSec.scrollIntoView({ behavior: "smooth" });
}

// Firestore 및 로컬 저장소 동시 저장
async function saveSubmissionToDB(reportData) {
  const localList = JSON.parse(localStorage.getItem("ray_mock_submissions") || "[]");
  localList.unshift(reportData);
  localStorage.setItem("ray_mock_submissions", JSON.stringify(localList));

  if (!db) return;
  try {
    await addDoc(collection(db, "mock_submissions"), {
      ...reportData,
      timestamp: serverTimestamp()
    });
  } catch (e) {
    console.error("Firestore 저장 오류:", e);
  }
}

// ==================== 관리자 모드 로직 ====================
async function openAdminDashboard() {
  const pw = prompt("선생님 관리자 비밀번호를 입력하세요:");
  if (pw !== ADMIN_PASSWORD) {
    alert("비밀번호가 일치하지 않습니다.");
    return;
  }
  document.getElementById("student-view").classList.add("hidden");
  document.getElementById("admin-view").classList.remove("hidden");
  await loadAdminSubmissions();
  await loadAdminSubmissions();
  renderAdminExamList();
}

async function loadAdminSubmissions() {
  let list = [];
  if (db) {
    try {
      const q = query(collection(db, "mock_submissions"), orderBy("timestamp", "desc"));
      const snap = await getDocs(q);
      snap.forEach((d) => list.push({ docId: d.id, ...d.data() }));
    } catch (e) {
      console.warn("DB 조회 실패, 로컬 데이터 표시:", e);
    }
  }
  if (list.length === 0) {
    list = JSON.parse(localStorage.getItem("ray_mock_submissions") || "[]");
  }
  cachedSubmissions = list;
  populateAdminReportSwitch(list);
  // 통계 계산
  document.getElementById("adm-total-count").textContent = `${list.length}명`;
  const avg = list.length
    ? Math.round(list.reduce((acc, cur) => acc + cur.convScore, 0) / list.length)
    : 0;
  document.getElementById("adm-avg-score").textContent = `${avg}점`;

  // 최다 오답 문항 집계
  const wrongCounts = {};
  list.forEach((sub) => {
    (sub.wrongList || []).forEach((w) => {
      wrongCounts[w.qNum] = (wrongCounts[w.qNum] || 0) + 1;
    });
  });
  const top3 = Object.entries(wrongCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([q, cnt]) => `${q}번(${cnt}명)`)
    .join(", ");
  document.getElementById("adm-top-wrong").textContent = top3 || "데이터 없음";

  // 학생별 성적 추이 드롭다운 갱신
  populateStudentTrendDropdown(list);

  // 테이블 렌더링
  const tbody = document.getElementById("admin-submissions-body");
  tbody.innerHTML = list
    .map(
      (s, idx) => `
    <tr class="hover:bg-blue-50/50">
      <td class="px-4 py-3 text-slate-500">${s.createdAtText || "-"}</td>
      <td class="px-4 py-3">
        <button type="button" data-name="${s.studentName}" class="select-trend-student font-bold text-blue-800 hover:underline text-left">
          ${s.studentName}
        </button>
      </td>
      <td class="px-4 py-3">${s.studentSchool}</td>
      <td class="px-4 py-3">${s.examTitle}</td>
      <td class="px-4 py-3 font-semibold">${s.rawScore}/${s.maxScore}</td>
      <td class="px-4 py-3 font-bold text-blue-700">${s.convScore}점</td>
      <td class="px-4 py-3 font-bold">${s.estGrade}등급</td>
      <td class="px-4 py-3 text-rose-600 font-semibold">${s.weakTopText}</td>
      <td class="px-4 py-3 space-x-1">
        <button data-idx="${idx}" class="view-rep-btn bg-blue-100 text-blue-800 font-bold px-2.5 py-1 rounded">리포트</button>
        ${s.docId ? `<button data-doc="${s.docId}" class="del-sub-btn bg-rose-100 text-rose-700 font-bold px-2 py-1 rounded">삭제</button>` : ""}
      </td>
    </tr>`
    )
    .join("");

  // 학생 이름 클릭 시 추이 분석으로 바로 이동
  document.querySelectorAll(".select-trend-student").forEach((btn) => {
    btn.onclick = () => {
      const name = btn.dataset.name;
      const selectEl = document.getElementById("trend-student-select");
      selectEl.value = name;
      renderStudentTrend(name);
      document.getElementById("student-trend-section").scrollIntoView({ behavior: "smooth" });
    };
  });

  // 개별 리포트 열기 이벤트
  document.querySelectorAll(".view-rep-btn").forEach((btn) => {
    btn.onclick = () => {
      const target = cachedSubmissions[Number(btn.dataset.idx)];
      document.getElementById("admin-view").classList.add("hidden");
      document.getElementById("student-view").classList.remove("hidden");
      renderReportUI(target);
    };
  });

  // 삭제 이벤트
  document.querySelectorAll(".del-sub-btn").forEach((btn) => {
    btn.onclick = async () => {
      if (!confirm("해당 학생의 성적 기록을 삭제할까요?")) return;
      await deleteDoc(doc(db, "mock_submissions", btn.dataset.doc));
      await loadAdminSubmissions();
    };
  });
}

// ==================== 학생별 성적 추이 분석 로직 ====================
function populateStudentTrendDropdown(list) {
  const selectEl = document.getElementById("trend-student-select");
  const trendContent = document.getElementById("trend-content");
  const emptyMsg = document.getElementById("trend-empty-msg");

  if (!list || list.length === 0) {
    selectEl.innerHTML = `<option value="">데이터 없음</option>`;
    trendContent.classList.add("hidden");
    emptyMsg.classList.remove("hidden");
    return;
  }

  // 학생별 응시 횟수 집계
  const countMap = {};
  list.forEach((s) => {
    const name = (s.studentName || "미입력 학생").trim();
    countMap[name] = (countMap[name] || 0) + 1;
  });

  const uniqueNames = Object.keys(countMap).sort((a, b) => a.localeCompare(b, "ko"));
  const prevSelected = selectEl.value;

  selectEl.innerHTML = uniqueNames
    .map((name) => `<option value="${name}">${name} (${countMap[name]}회 응시)</option>`)
    .join("");

  const targetName = uniqueNames.includes(prevSelected) ? prevSelected : uniqueNames[0];
  selectEl.value = targetName;
  renderStudentTrend(targetName);
}

function renderStudentTrend(studentName) {
  const trendContent = document.getElementById("trend-content");
  const emptyMsg = document.getElementById("trend-empty-msg");

  // 최신순 배열(cachedSubmissions)에서 해당 학생 기록만 추출 후 과거 -> 최신(시간순) 정렬
  const records = cachedSubmissions
    .filter((s) => (s.studentName || "미입력 학생").trim() === studentName)
    .slice()
    .reverse();

  if (records.length === 0) {
    trendContent.classList.add("hidden");
    emptyMsg.classList.remove("hidden");
    return;
  }

  emptyMsg.classList.add("hidden");
  trendContent.classList.remove("hidden");

  // 1. 요약 지표 계산
  const totalCount = records.length;
  const avgScore = Math.round(records.reduce((sum, r) => sum + r.convScore, 0) / totalCount);
  const maxScore = Math.max(...records.map((r) => r.convScore));
  const latest = records[records.length - 1];
  const prev = records.length >= 2 ? records[records.length - 2] : null;

  let diffHtml = `<span class="text-slate-900">최고 ${maxScore}점</span>`;
  if (prev) {
    const diff = latest.convScore - prev.convScore;
    if (diff > 0) {
      diffHtml += ` <span class="text-xs font-bold text-blue-700 bg-blue-100 px-1.5 py-0.5 rounded ml-1">▲ +${diff}점</span>`;
    } else if (diff < 0) {
      diffHtml += ` <span class="text-xs font-bold text-rose-600 bg-rose-100 px-1.5 py-0.5 rounded ml-1">▼ ${diff}점</span>`;
    } else {
      diffHtml += ` <span class="text-xs font-bold text-slate-600 bg-slate-200 px-1.5 py-0.5 rounded ml-1">- 0점</span>`;
    }
  } else {
    diffHtml += ` <span class="text-xs text-slate-400 font-medium ml-1">(첫 응시)</span>`;
  }

  // 누적 오답 유형 집계
  const weakTypeCount = {};
  records.forEach((r) => {
    (r.wrongList || []).forEach((w) => {
      weakTypeCount[w.type] = (weakTypeCount[w.type] || 0) + 1;
    });
  });
  const topWeakEntry = Object.entries(weakTypeCount).sort((a, b) => b[1] - a[1])[0];
  const cumulativeWeakText = topWeakEntry
    ? `${topWeakEntry[0]} (누적 ${topWeakEntry[1]}문항 오답)`
    : "오답 없음";

  document.getElementById("trend-exam-count").textContent = `${totalCount}회`;
  document.getElementById("trend-avg-score").textContent = `${avgScore}점`;
  document.getElementById("trend-diff-score").innerHTML = diffHtml;
  document.getElementById("trend-weak-type").textContent = cumulativeWeakText;

  // 2. 회차별 이력 표 렌더링 (최신순 표시)
  const historyBody = document.getElementById("trend-history-body");
  historyBody.innerHTML = records
    .slice()
    .reverse()
    .map(
      (r) => `
      <tr>
        <td class="px-3 py-2">
          <div class="font-bold text-slate-800 truncate max-w-[140px]" title="${r.examTitle}">${r.examTitle}</div>
          <div class="text-[11px] text-slate-400">${r.createdAtText || "-"}</div>
        </td>
        <td class="px-3 py-2 font-black text-blue-700">${r.convScore}점</td>
        <td class="px-3 py-2 font-bold">${r.estGrade}등급</td>
        <td class="px-3 py-2 text-rose-600 font-semibold">${r.weakTopText}</td>
      </tr>`
    )
    .join("");

  // 3. 성적 추이 꺾은선 그래프 렌더링
  const labels = records.map((r, i) => {
    const shortTitle = r.examTitle.length > 12 ? r.examTitle.slice(0, 12) + "…" : r.examTitle;
    return `${i + 1}회 (${shortTitle})`;
  });
  const convScores = records.map((r) => r.convScore);
  const pt3Accs = records.map((r) => r.pt3Acc ?? 0);

  const ctx = document.getElementById("student-trend-chart").getContext("2d");
  if (trendChartInstance) trendChartInstance.destroy();
  trendChartInstance = new Chart(ctx, {
    type: "line",
    data: {
      labels,
      datasets: [
        {
          label: "100점 환산 점수",
          data: convScores,
          borderColor: "#1d4ed8",
          backgroundColor: "rgba(29, 78, 216, 0.12)",
          borderWidth: 3,
          pointRadius: 5,
          pointBackgroundColor: "#1e3a8a",
          fill: true,
          tension: 0.25
        },
        {
          label: "3점 고난도 정답률(%)",
          data: pt3Accs,
          borderColor: "#e11d48",
          backgroundColor: "transparent",
          borderWidth: 2,
          borderDash: [5, 5],
          pointRadius: 4,
          pointBackgroundColor: "#e11d48",
          tension: 0.25
        }
      ]
    },
    options: {
      responsive: true,
      scales: {
        y: { min: 0, max: 100 }
      },
      plugins: {
        legend: { position: "top" }
      }
    }
  });
}

// 새 시험지 정답표 저장
async function saveNewExam() {
  const title = document.getElementById("new-exam-title").value.trim();
  const ansStr = document.getElementById("new-exam-answers").value.replace(/\s+/g, "");
  const ptsStr = document.getElementById("new-exam-3pts").value;

  if (!title || ansStr.length !== 45 || !/^[1-5]{45}$/.test(ansStr)) {
    alert("시험지 이름과 1~5 사이의 숫자 45자리 정답을 정확히 입력하세요.");
    return;
  }

  const answers = ansStr.split("").map(Number);
  const threePoints = ptsStr.split(",").map((n) => Number(n.trim())).filter(Boolean);
  const newExam = { title, answers, threePoints };

  if (db) {
    await addDoc(collection(db, "mock_exams"), newExam);
  }
  exams.push(newExam);
  renderExamSelect();
  alert("새 시험지 정답표가 등록되었습니다!");
}
// 등록된 시험지 목록 및 정답표 렌더링 (수정/삭제 포함)
function renderAdminExamList() {
  const container = document.getElementById("admin-exams-list");
  if (!container) return;

  if (exams.length === 0) {
    container.innerHTML = `<p class="text-sm text-slate-400 text-center py-6">등록된 시험지가 없습니다.</p>`;
    return;
  }

  container.innerHTML = exams
    .map((ex, idx) => {
      const isDefault = !ex.docId;
      return `
        <div class="border border-slate-200 rounded-xl p-4 bg-slate-50/70 space-y-2.5">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex items-center gap-2">
              <span class="text-xs font-bold px-2 py-0.5 rounded ${
                isDefault ? "bg-slate-200 text-slate-600" : "bg-blue-100 text-blue-700"
              }">
                ${isDefault ? "기본 내장" : "Firebase 저장"}
              </span>
              <span class="font-bold text-slate-800 text-sm">${ex.title}</span>
            </div>
            <div class="flex items-center gap-1.5">
              ${
                isDefault
                  ? `<span class="text-[11px] text-slate-400">기본 시험지 수정/삭제 불가</span>`
                  : `
                    <button type="button" data-idx="${idx}" class="edit-exam-btn bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold px-3 py-1 rounded-lg">수정</button>
                    <button type="button" data-doc="${ex.docId}" data-title="${ex.title}" class="delete-exam-btn bg-rose-500 hover:bg-rose-600 text-white text-xs font-bold px-3 py-1 rounded-lg">삭제</button>
                  `
              }
            </div>
          </div>

          <div class="text-xs bg-white border border-slate-200 rounded-lg p-2.5 space-y-1">
            <div class="flex gap-2">
              <span class="font-bold text-slate-500 shrink-0 w-16">3점 문항:</span>
              <span class="font-mono text-rose-600 font-semibold">${(ex.threePoints || []).join(", ") || "없음"}</span>
            </div>
            <div class="flex gap-2">
              <span class="font-bold text-slate-500 shrink-0 w-16">정답(1~45):</span>
              <span class="font-mono text-slate-700 break-all leading-relaxed">${(ex.answers || [])
                .map((ans, i) => `${i + 1}:${ans}`)
                .join("  ")}</span>
            </div>
          </div>
        </div>
      `;
    })
    .join("");

  container.querySelectorAll(".edit-exam-btn").forEach((btn) => {
    btn.onclick = () => editExamPrompt(Number(btn.dataset.idx));
  });

  container.querySelectorAll(".delete-exam-btn").forEach((btn) => {
    btn.onclick = () => deleteSavedExam(btn.dataset.doc, btn.dataset.title);
  });
}

// 시험지 수정
async function editExamPrompt(idx) {
  const target = exams[idx];
  if (!target || !target.docId) return;

  const newTitle = prompt("시험지 이름을 입력하세요:", target.title);
  if (newTitle === null) return;

  const curAnswersStr = (target.answers || []).join("");
  const newAnswersStr = prompt(
    "1~45번 정답 45자리를 숫자(1~5)로 연속 입력하세요:\n(현재 길이: " + curAnswersStr.length + "자리)",
    curAnswersStr
  );
  if (newAnswersStr === null) return;

  const cleanAnswers = newAnswersStr.replace(/[^1-5]/g, "");
  if (cleanAnswers.length !== 45) {
    alert(`정답은 1~5 숫자 45개여야 합니다. (현재 입력: ${cleanAnswers.length}개)`);
    return;
  }

  const curThreeStr = (target.threePoints || []).join(",");
  const newThreeStr = prompt(
    "3점 문항 번호를 쉼표로 구분해 입력하세요 (예: 12,15,21,29,33,34):",
    curThreeStr
  );
  if (newThreeStr === null) return;

  const newAnswers = cleanAnswers.split("").map(Number);
  const newThreePoints = newThreeStr
    .split(",")
    .map((n) => Number(n.trim()))
    .filter((n) => !isNaN(n) && n >= 1 && n <= 45);

  const updated = {
    title: newTitle.trim() || target.title,
    answers: newAnswers,
    threePoints: newThreePoints,
  };

  try {
    if (db) {
      await updateDoc(doc(db, "mock_exams", target.docId), updated);
    }
    exams[idx] = { ...target, ...updated };
    renderExamSelect();
    renderAdminExamList();
    alert("시험지 정보가 수정되었습니다!");
  } catch (e) {
    console.error("시험지 수정 실패:", e);
    alert("수정 중 오류가 발생했습니다. 콘솔을 확인해 주세요.");
  }
}

// 시험지 삭제
async function deleteSavedExam(docId, title) {
  if (!confirm(`"${title}" 시험지를 정말 삭제할까요?\n(삭제하면 복구할 수 없습니다.)`)) return;
  try {
    if (db) {
      await deleteDoc(doc(db, "mock_exams", docId));
    }
    exams = exams.filter((e) => e.docId !== docId);
    renderExamSelect();
    renderAdminExamList();
    alert("시험지가 삭제되었습니다.");
  } catch (e) {
    console.error("시험지 삭제 실패:", e);
    alert("삭제 중 오류가 발생했습니다.");
  }
}
// CSV 엑셀 내보내기
function exportCSV() {
  if (cachedSubmissions.length === 0) return alert("내보낼 데이터가 없습니다.");
  const header = ["제출일시", "학생명", "학년", "시험명", "원점수", "만점", "환산점수", "예상등급", "최약유형"];
  const rows = cachedSubmissions.map((s) => [
    `"${s.createdAtText}"`, `"${s.studentName}"`, `"${s.studentSchool}"`,
    `"${s.examTitle}"`, s.rawScore, s.maxScore, s.convScore, s.estGrade, `"${s.weakTopText}"`
  ]);
  const csvContent = "\uFEFF" + [header.join(","), ...rows.map((r) => r.join(","))].join("\n");
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `모의고사_성적현황_${new Date().toISOString().slice(0, 10)}.csv`;
  link.click();
}

// 이벤트 바인딩
function bindEvents() {
  document.getElementById("refresh-exams-btn").onclick = async () => {
    exams = [...DEFAULT_EXAMS];
    await loadCustomExams();
    renderExamSelect();
    renderAdminExamList();
  };
  // 오답 선지 분석 데이터(JSON) Firestore 저장
  const saveDistractorBtn = document.getElementById("saveDistractorBtn");
  if (saveDistractorBtn) {
    saveDistractorBtn.onclick = async () => {
      const examId = document.getElementById("analysisExamIdInput").value.trim();
      const rawJson = document.getElementById("distractorJsonInput").value.trim();

      if (!examId || !rawJson) {
        alert("문서 ID와 JSON 데이터를 모두 입력해 주세요.");
        return;
      }

      try {
        const parsed = JSON.parse(rawJson);
        const analysisData = parsed.distractorAnalysis || parsed;

        const examRef = doc(db, "mock_exams", examId);
        await updateDoc(examRef, {
          distractorAnalysis: analysisData,
        });

        alert("오답 선지 분석 데이터가 Firestore에 성공적으로 저장되었습니다!");
        document.getElementById("distractorJsonInput").value = "";
      } catch (err) {
        console.error("오답 분석 데이터 저장 오류:", err);
        alert("저장 실패: JSON 형식이 올바른지 또는 문서 ID가 맞는지 확인해 주세요.");
      }
    };
  }
  modeSelect.onchange = () => {
    const box = document.getElementById("custom-range-box");
    if (modeSelect.value === "custom") {
      box.classList.remove("hidden");
      if (customQuestions.length === 0) {
        const inputVal = document.getElementById("custom-q-input").value;
        customQuestions = parseCustomQuestions(inputVal);
      }
      if (customQuestions.length > 0) activeQuestion = customQuestions[0];
    } else {
      box.classList.add("hidden");
      activeQuestion = modeSelect.value === "reading" ? 18 : 1;
    }
    renderOMR();
  };

  document.getElementById("apply-custom-q-btn").onclick = () => {
    const inputVal = document.getElementById("custom-q-input").value;
    customQuestions = parseCustomQuestions(inputVal);
    const summary = document.getElementById("custom-q-summary");
    if (customQuestions.length === 0) {
      summary.textContent = "올바른 문항 번호(1~45)를 입력해주세요. 예: 18-24, 29, 31-34";
    } else {
      summary.textContent = `선택 완료: 총 ${customQuestions.length}문항 (${customQuestions.join(", ")}번)`;
      activeQuestion = customQuestions[0];
    }
    renderOMR();
  };

  document.querySelectorAll(".quick-q-btn").forEach((btn) => {
    btn.onclick = () => {
      document.getElementById("custom-q-input").value = btn.dataset.range;
      document.getElementById("apply-custom-q-btn").click();
    };
  });

  // 키보드 숫자 1~5 빠른 입력 지원
  document.addEventListener("keydown", (e) => {
    if (["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement.tagName)) return;
    if (document.activeElement.isContentEditable) return;
    if (["1", "2", "3", "4", "5"].includes(e.key)) {
      selectAnswer(activeQuestion, Number(e.key));
    }
  });

  document.getElementById("submit-grade-btn").onclick = gradeAndGenerateReport;
  document.getElementById("reset-omr-btn").onclick = () => {
    userAnswers = Array(45).fill(null);
    activeQuestion = modeSelect.value === "reading" ? 18 : 1;
    renderOMR();
  };

  // 샘플 채우기 (상위권/중위권)
  document.getElementById("fill-sample-high").onclick = () => {
    const base = [...exams[Number(examSelect.value)].answers];
    base[32] = (base[32] % 5) + 1; // 33번 오답
    base[33] = (base[33] % 5) + 1; // 34번 오답
    userAnswers = base;
    renderOMR();
  };
  document.getElementById("fill-sample-mid").onclick = () => {
    const base = [...exams[Number(examSelect.value)].answers];
    [20, 28, 29, 31, 32, 33, 36, 37, 38, 41].forEach((idx) => {
      base[idx] = (base[idx] % 5) + 1;
    });
    userAnswers = base;
    renderOMR();
  };

  // 탭 전환
  document.getElementById("tab-student-btn").onclick = () => {
    document.getElementById("admin-view").classList.add("hidden");
    document.getElementById("student-view").classList.remove("hidden");
  };
  document.getElementById("tab-admin-btn").onclick = openAdminDashboard;
  document.getElementById("refresh-admin-btn").onclick = loadAdminSubmissions;
  document.getElementById("save-new-exam-btn").onclick = saveNewExam;
  document.getElementById("export-csv-btn").onclick = exportCSV;
  document.getElementById("trend-student-select").onchange = (e) => {
    renderStudentTrend(e.target.value);
  };
  const repAdminSwitch = document.getElementById("rep-admin-switch");
  if (repAdminSwitch) {
    repAdminSwitch.onchange = () => {
      const idx = repAdminSwitch.value;
      if (idx === "" || !window.__adminSubmissions) return;

      const selected = window.__adminSubmissions[Number(idx)];
      if (!selected) return;

      if (typeof renderReportUI === "function") {
        renderReportUI(selected);
      }
    };
  }
}

init();
// 관리자 모드 리포트 전환용 드롭다운 채우기
function populateAdminReportSwitch(submissions) {
  const select = document.getElementById("rep-admin-switch");
  if (!select || !Array.isArray(submissions)) return;

  window.__adminSubmissions = submissions;

  select.innerHTML =
    `<option value="">학생 선택...</option>` +
    submissions
      .map((s, idx) => {
        const name = s.studentName || s.name || "이름없음";
        const school = s.studentSchool ? ` (${s.studentSchool})` : "";
        const exam = s.examTitle || s.examName || "";
        return `<option value="${idx}">${name}${school} - ${exam}</option>`;
      })
      .join("");
}