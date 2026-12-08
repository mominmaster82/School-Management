import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Archive, Award, Bell, BookOpen, BriefcaseBusiness, CalendarDays, Check, Cloud,
  ChevronRight, ClipboardCheck, Download, GraduationCap, LayoutDashboard,
  Plus, Printer, RotateCcw, Save, Search, Settings2, ShieldCheck, Trash2,
  UserRound, Users, WifiOff, X, LogOut, LockKeyhole, ReceiptText, FileSpreadsheet,
  Upload, ContactRound, BookMarked, NotebookPen, ArrowRightLeft,
} from "lucide-react";
import {
  clearCloudQueue,
  createInitialState,
  enqueueCloudState,
  getCloudQueue,
  isValidBackup,
  loadState,
  saveState,
} from "./db.js";
import { createAccount, verifyAccount } from "./auth.js";
import { downloadCsv, parseCsv } from "./csv.js";
import { cloudConfigurationIncomplete, cloudEnabled } from "./cloud-config.js";
import LoginScreen from "./components/LoginScreen.jsx";

const navigation = [
  ["dashboard", "ড্যাশবোর্ড", LayoutDashboard],
  ["child-survey", "শিশু জরিপ", FileSpreadsheet],
  ["students", "শিক্ষার্থী", Users],
  ["staff", "শিক্ষক ও কর্মচারী", BriefcaseBusiness],
  ["accounts", "শিক্ষক লগইন", LockKeyhole],
  ["fees", "ফি ও লেজার", ReceiptText],
  ["attendance", "উপস্থিতি", ClipboardCheck],
  ["attendance-report", "উপস্থিতি রিপোর্ট", FileSpreadsheet],
  ["homework", "বাড়ির কাজ", NotebookPen],
  ["promotions", "শ্রেণি প্রমোশন", ArrowRightLeft],
  ["subjects", "বিষয় সেটআপ", BookMarked],
  ["exams", "পরীক্ষা ও ফলাফল", Award],
  ["notices", "নোটিশ", Bell],
  ["documents", "প্রিন্ট ও রিপোর্ট", Printer],
  ["printables", "প্রবেশপত্র ও সনদ", ContactRound],
  ["school", "বিদ্যালয়ের তথ্য", Settings2],
];

const grades = ["প্রাক-প্রাথমিক", "১ম", "২য়", "৩য়", "৪র্থ", "৫ম"];
const feeCategories = ["ভর্তি ফি", "সেশন ফি", "মাসিক বেতন", "পরিবহণ ফি", "জরিমানা", "পরীক্ষার ফি", "অন্যান্য ফি"];
const bengaliMonths = ["জানুয়ারি", "ফেব্রুয়ারি", "মার্চ", "এপ্রিল", "মে", "জুন", "জুলাই", "আগস্ট", "সেপ্টেম্বর", "অক্টোবর", "নভেম্বর", "ডিসেম্বর"];
const subjectsDefault = ["বাংলা", "ইংরেজি", "গণিত", "প্রাথমিক বিজ্ঞান", "বাংলাদেশ ও বিশ্বপরিচয়"];
const examTypes = ["প্রথম প্রান্তিক", "দ্বিতীয় প্রান্তিক", "তৃতীয় প্রান্তিক", "মাসিক পরীক্ষা"];
const nextGrade = (grade) => grades[grades.indexOf(grade) + 1] || "";
const makeDefaultSubjects = () => Object.fromEntries(grades.map((grade) => [
  grade,
  subjectsDefault.map((name, index) => ({ id: `${grade}-subject-${index + 1}`, name })),
]));
const normalizeGradeSubjects = (configured) => {
  const defaults = makeDefaultSubjects();
  return Object.fromEntries(grades.map((grade) => [
    grade,
    Array.isArray(configured?.[grade]) ? configured[grade] : defaults[grade],
  ]));
};
const makeDefaultBreakdown = (subjects) => Object.fromEntries(subjects.map((subject) => [
  subject.id,
  { continuousMax: 50, terminalMax: 50 },
]));
const normalizeExam = (exam) => {
  if (!Array.isArray(exam.subjects)) return exam;
  if (exam.subjects.every((subject) => subject && typeof subject === "object" && subject.id)) return exam;
  const legacyMarks = exam.marks || {};
  const subjects = exam.subjects.map((name, index) => ({
    id: `${exam.id}-subject-${index + 1}`,
    name: String(name),
    continuousMax: 50,
    terminalMax: 50,
  }));
  const marks = Object.fromEntries(Object.entries(legacyMarks).map(([studentId, studentMarks]) => [
    studentId,
    Object.fromEntries(subjects.map((subject) => {
      const legacyTotal = Number(studentMarks?.[subject.name] || 0);
      return [subject.id, {
        continuous: Math.min(50, legacyTotal),
        terminal: Math.max(0, Math.min(50, legacyTotal - 50)),
      }];
    })),
  ]));
  return { ...exam, type: exam.type || "পূর্বের পরীক্ষা", subjects, marks };
};
const today = () => {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};
const makeId = () => globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`;
const activeStudents = (students) => students.filter((student) => !["নিষ্ক্রিয়", "স্নাতক"].includes(student.status));
const studentGradeForYear = (student, year, promotions) => {
  const laterPromotion = promotions
    .filter((promotion) => promotion.studentIds?.includes(student.id) && Number(promotion.toYear) > Number(year))
    .sort((first, second) => Number(first.toYear) - Number(second.toYear))[0];
  if (laterPromotion) return laterPromotion.fromGrade;
  if (!student.academicYear || String(student.academicYear) === String(year)) return student.grade;
  return "";
};
const studentsForExam = (exam, students, promotions) => (
  Array.isArray(exam.studentIds)
    ? students.filter((student) => exam.studentIds.includes(student.id))
    : students.filter((student) => studentGradeForYear(student, exam.year, promotions) === exam.grade)
);
const studentCsvFields = [
  ["roll", "রোল"], ["name", "নাম"], ["grade", "শ্রেণি"], ["academicYear", "শিক্ষাবর্ষ"], ["section", "শাখা"],
  ["studentId", "শিক্ষার্থী আইডি"], ["gender", "লিঙ্গ"], ["birthDate", "জন্মতারিখ"],
  ["fatherName", "পিতার নাম"], ["motherName", "মাতার নাম"], ["guardian", "অভিভাবকের নাম"], ["phone", "অভিভাবকের ফোন"],
  ["admissionDate", "ভর্তির তারিখ"], ["village", "গ্রাম"], ["union", "ইউনিয়ন"], ["upazila", "উপজেলা"],
  ["district", "জেলা"], ["address", "অন্যান্য ঠিকানা"], ["status", "অবস্থা"],
];
const csvHeaderAliases = new Map(studentCsvFields.flatMap(([key, label]) => [
  [key.toLowerCase(), key], [label.toLowerCase(), key],
]));
const formatMoney = (value) => new Intl.NumberFormat("bn-BD", { maximumFractionDigits: 2 }).format(value);
const studentCsvRows = (students) => [
  studentCsvFields.map(([, label]) => label),
  ...students.map((student) => studentCsvFields.map(([key]) => student[key] || "")),
];

function Field({ label, children, className = "" }) {
  return <label className={`field ${className}`}><span>{label}</span>{children}</label>;
}

function EmptyState({ message }) {
  return <div className="empty-state"><div className="empty-icon"><BookOpen size={22} /></div><p>{message}</p></div>;
}

function StudentDocumentIdentity({ student }) {
  const address = [
    student.village && `গ্রাম: ${student.village}`,
    student.union && `ইউনিয়ন: ${student.union}`,
    student.upazila && `উপজেলা: ${student.upazila}`,
    student.district && `জেলা: ${student.district}`,
  ].filter(Boolean).join(" · ");
  return <div className="certificate-identity">
    <div><span>শিক্ষার্থীর নাম</span><strong>{student.name || "—"}</strong></div>
    <div><span>পিতার নাম</span><strong>{student.fatherName || student.guardian || "—"}</strong></div>
    <div><span>মাতার নাম</span><strong>{student.motherName || "—"}</strong></div>
    <div><span>রোল / শিক্ষার্থী আইডি</span><strong>{student.roll || "—"} / {student.studentId || "—"}</strong></div>
    <div><span>শ্রেণি / শাখা</span><strong>{student.grade || "—"}{student.section ? ` / ${student.section}` : ""}</strong></div>
    <div><span>শিক্ষাবর্ষ</span><strong>{student.academicYear || "—"}</strong></div>
    <div className="certificate-address"><span>স্থায়ী ঠিকানা</span><strong>{address || student.address || "নথিতে উল্লেখ নেই"}</strong></div>
  </div>;
}

function App() {
  const [data, setData] = useState(null);
  const [activeTab, setActiveTab] = useState("dashboard");
  const [notice, setNotice] = useState("");
  const [saveStatus, setSaveStatus] = useState("loading");
  const [queuedSyncCount, setQueuedSyncCount] = useState(0);
  const [search, setSearch] = useState("");
  const [selectedDate, setSelectedDate] = useState(today());
  const [selectedGrade, setSelectedGrade] = useState("১ম");
  const [selectedExam, setSelectedExam] = useState("");
  const [examDraftGrade, setExamDraftGrade] = useState("১ম");
  const [examDraftType, setExamDraftType] = useState("প্রথম প্রান্তিক");
  const [examDraftBreakdown, setExamDraftBreakdown] = useState({});
  const [subjectDraftGrade, setSubjectDraftGrade] = useState("১ম");
  const [studentForm, setStudentForm] = useState(null);
  const [childSurveyForm, setChildSurveyForm] = useState(null);
  const [staffForm, setStaffForm] = useState(null);
  const [noticeForm, setNoticeForm] = useState(false);
  const [examForm, setExamForm] = useState(false);
  const [backupError, setBackupError] = useState("");
  const [sessionUser, setSessionUser] = useState(null);
  const [cloudTenant, setCloudTenant] = useState(null);
  const [authError, setAuthError] = useState("");
  const [authNotice, setAuthNotice] = useState("");
  const [superAdminSession, setSuperAdminSession] = useState(null);
  const [tenantRequests, setTenantRequests] = useState([]);
  const [approvalError, setApprovalError] = useState("");
  const [pendingTenantSignup, setPendingTenantSignup] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem("schoolPendingSignup") || "null");
    } catch (error) {
      console.error("অসমাপ্ত signup তথ্য পড়া যায়নি:", error);
      return null;
    }
  });
  const [accountForm, setAccountForm] = useState(false);
  const [feeForm, setFeeForm] = useState(false);
  const [feeSetupForm, setFeeSetupForm] = useState(false);
  const [feeSetupFrequency, setFeeSetupFrequency] = useState("বার্ষিক");
  const [feeYear, setFeeYear] = useState(String(new Date().getFullYear()));
  const [feeStudentId, setFeeStudentId] = useState("");
  const [feeCategory, setFeeCategory] = useState("");
  const [ledgerStudentId, setLedgerStudentId] = useState("");
  const [ledgerYear, setLedgerYear] = useState(String(new Date().getFullYear()));
  const [reportStart, setReportStart] = useState(`${new Date().getFullYear()}-01-01`);
  const [reportEnd, setReportEnd] = useState(today());
  const [reportGrade, setReportGrade] = useState("সব শ্রেণি");
  const [printGrade, setPrintGrade] = useState("১ম");
  const [printExam, setPrintExam] = useState("");
  const [printType, setPrintType] = useState("admit");
  const [printStudentId, setPrintStudentId] = useState("");
  const [documentIssueDate, setDocumentIssueDate] = useState(today());
  const [documentReason, setDocumentReason] = useState("");
  const [documentNumber, setDocumentNumber] = useState(`DOC-${new Date().getFullYear()}-001`);
  const [homeworkForm, setHomeworkForm] = useState(false);
  const [homeworkGrade, setHomeworkGrade] = useState("১ম");
  const [promotionFromYear, setPromotionFromYear] = useState(String(new Date().getFullYear()));
  const [promotionToYear, setPromotionToYear] = useState(String(new Date().getFullYear() + 1));
  const [csvError, setCsvError] = useState("");
  const dataRef = useRef(null);
  const [installPrompt, setInstallPrompt] = useState(null);

  useEffect(() => {
    let mounted = true;
    if (cloudConfigurationIncomplete) return () => { mounted = false; };
    if (cloudEnabled) {
      const initial = createInitialState();
      dataRef.current = initial;
      setData(initial);
      setSaveStatus("saved");
      return () => { mounted = false; };
    }
    loadState().then((stored) => {
      if (!mounted) return;
      const loaded = {
        ...createInitialState(),
        ...stored,
        school: { ...createInitialState().school, ...(stored.school || {}) },
        users: Array.isArray(stored.users) ? stored.users : [],
        childSurveys: Array.isArray(stored.childSurveys) ? stored.childSurveys : [],
        fees: Array.isArray(stored.fees) ? stored.fees : [],
        feeStructures: Array.isArray(stored.feeStructures) ? stored.feeStructures : [],
        gradeSubjects: normalizeGradeSubjects(stored.gradeSubjects),
        exams: Array.isArray(stored.exams) ? stored.exams.map(normalizeExam) : [],
        homework: Array.isArray(stored.homework) ? stored.homework : [],
        promotions: Array.isArray(stored.promotions) ? stored.promotions : [],
      };
      dataRef.current = loaded;
      setData(loaded);
      setPromotionFromYear(loaded.school.academicYear || String(new Date().getFullYear()));
      setPromotionToYear(String(Number(loaded.school.academicYear || new Date().getFullYear()) + 1));
      setSaveStatus("saved");
    }).catch((error) => {
      console.error("বিদ্যালয়ের তথ্য লোড করা যায়নি:", error);
      if (mounted) {
        setSaveStatus("error");
        setNotice(`সংরক্ষিত তথ্য খোলা যায়নি: ${error.message}`);
      }
    });
    return () => { mounted = false; };
  }, []);

  useEffect(() => {
    const handleInstallPrompt = (event) => {
      event.preventDefault();
      setInstallPrompt(event);
    };
    const handleAppInstalled = () => setInstallPrompt(null);
    window.addEventListener("beforeinstallprompt", handleInstallPrompt);
    window.addEventListener("appinstalled", handleAppInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", handleInstallPrompt);
      window.removeEventListener("appinstalled", handleAppInstalled);
    };
  }, []);

  useEffect(() => {
    if (!cloudEnabled || !cloudTenant) return;
    let stopped = false;

    const flushQueue = async () => {
      if (!navigator.onLine) return;
      try {
        const queue = await getCloudQueue(cloudTenant.slug);
        setQueuedSyncCount(queue.length);
        if (!queue.length) return;
        const { persistTenantState } = await import("./cloud.js");
        for (const item of queue) {
          await persistTenantState(cloudTenant.slug, item.state, item.state);
          if (stopped) return;
        }
        await clearCloudQueue(cloudTenant.slug);
        setQueuedSyncCount(0);
        setSaveStatus("saved");
        setNotice("অফলাইনে করা তথ্য সফলভাবে অনলাইন sync হয়েছে।");
      } catch (error) {
        console.error("অফলাইন sync queue সম্পন্ন হয়নি:", error);
        setSaveStatus("error");
        setNotice(error.message || "অফলাইন তথ্য sync করা হয়নি।");
      }
    };

    const handleOnline = () => { flushQueue(); };
    window.addEventListener("online", handleOnline);
    flushQueue();
    return () => {
      stopped = true;
      window.removeEventListener("online", handleOnline);
    };
  }, [cloudTenant]);

  const installApp = async () => {
    if (!installPrompt) return;
    try {
      await installPrompt.prompt();
      await installPrompt.userChoice;
      setInstallPrompt(null);
    } catch (error) {
      console.error("PWA ইনস্টল করা যায়নি:", error);
      setNotice("অ্যাপ ইনস্টল করা যায়নি। ব্রাউজারের মেনু থেকে আবার চেষ্টা করুন।");
      setInstallPrompt(null);
    }
  };

  const persist = async (next) => {
    const previous = dataRef.current;
    dataRef.current = next;
    setData(next);
    setSaveStatus("saving");
    try {
      if (cloudEnabled) {
        if (!cloudTenant) throw new Error("ক্লাউড সেশন পাওয়া যায়নি। আবার লগইন করুন।");
        const { persistTenantState } = await import("./cloud.js");
        await persistTenantState(cloudTenant.slug, next, previous);
      } else {
        await saveState(next);
      }
      setSaveStatus("saved");
    } catch (error) {
      console.error(cloudEnabled ? "ক্লাউডে তথ্য সংরক্ষণ করা যায়নি:" : "ডিভাইসে তথ্য সংরক্ষণ করা যায়নি:", error);
      if (cloudEnabled && cloudTenant) {
        try {
          await enqueueCloudState(cloudTenant.slug, next);
          const queue = await getCloudQueue(cloudTenant.slug);
          setQueuedSyncCount(queue.length);
          setSaveStatus("queued");
          setNotice("ইন্টারনেট নেই বা sync ব্যর্থ: পরিবর্তন নিরাপদ queue-তে রাখা হয়েছে।");
          return;
        } catch (queueError) {
          console.error("Cloud sync queue তৈরি হয়নি:", queueError);
        }
      }
      setSaveStatus("error");
      setNotice(`${cloudEnabled ? "অনলাইনে" : "ডিভাইসে"} তথ্য সংরক্ষণ ব্যর্থ: ${error.message}`);
    }
  };

  const update = (updater) => {
    const current = dataRef.current;
    if (!current) return;
    persist(typeof updater === "function" ? updater(current) : updater);
  };

  const filteredStudents = useMemo(() => {
    if (!data) return [];
    const query = search.trim().toLocaleLowerCase();
    return data.students.filter((student) => (
      (!query || [student.name, student.roll, student.studentId, student.guardian, student.phone]
        .some((value) => String(value || "").toLocaleLowerCase().includes(query))) &&
      (activeTab !== "attendance" || student.grade === selectedGrade)
    ));
  }, [data, search, activeTab, selectedGrade]);

  const pageTitle = navigation.find(([key]) => key === activeTab)?.[1] || "বিদ্যালয় ব্যবস্থাপনা";
  const studentsOnRoll = data ? activeStudents(data.students) : [];
  const currentAttendance = data?.attendance?.[selectedDate] || {};
  const attendanceForGrade = data ? studentsOnRoll.filter((student) => student.grade === selectedGrade) : [];
  const canManageAccounts = sessionUser?.role === "admin";
  const currentPrintExam = data?.exams.find((exam) => exam.id === printExam) || data?.exams[0];
  const printableStudents = ["attestation", "transfer"].includes(printType)
    ? (data?.students || []).filter((student) => student.grade === printGrade)
    : currentPrintExam && currentPrintExam.grade === printGrade
      ? studentsForExam(currentPrintExam, data?.students || [], data?.promotions || [])
      : studentsOnRoll.filter((student) => student.grade === printGrade);
  const printExamMatchesGrade = !currentPrintExam || currentPrintExam.grade === printGrade;
  const academicYears = data ? [...new Set([
    data.school.academicYear,
    ...data.students.map((student) => student.academicYear),
    ...data.feeStructures.map((structure) => structure.academicYear),
    ...data.fees.map((fee) => fee.academicYear || fee.date?.slice(0, 4)),
  ].filter(Boolean).map(String))].sort((first, second) => Number(second) - Number(first)) : [];
  const feeAcademicYear = (fee) => String(fee.academicYear || fee.date?.slice(0, 4) || data.school.academicYear);
  const feesForYear = data ? data.fees.filter((fee) => feeAcademicYear(fee) === feeYear) : [];
  const selectedFeeStudent = data?.students.find((student) => student.id === feeStudentId);
  const selectedFeeGrade = selectedFeeStudent
    ? studentGradeForYear(selectedFeeStudent, feeYear, data.promotions) || selectedFeeStudent.grade
    : "";
  const paymentCategories = data ? [...new Set(data.feeStructures
    .filter((structure) => structure.academicYear === feeYear && structure.grade === selectedFeeGrade)
    .map((structure) => structure.category))] : [];
  const selectedPaymentStructure = data?.feeStructures.find((structure) => (
    structure.academicYear === feeYear && structure.grade === selectedFeeGrade && structure.category === feeCategory
  ));
  const ledgerStudent = data?.students.find((student) => student.id === ledgerStudentId);
  const ledgerGrade = ledgerStudent
    ? studentGradeForYear(ledgerStudent, ledgerYear, data.promotions) || ledgerStudent.grade
    : "";
  const ledgerStructures = ledgerStudent ? data.feeStructures.filter((structure) => (
    structure.academicYear === ledgerYear && structure.grade === ledgerGrade
  )) : [];
  const ledgerPayments = ledgerStudent ? data.fees.filter((fee) => (
    fee.studentId === ledgerStudent.id && feeAcademicYear(fee) === ledgerYear
  )) : [];
  const ledgerRows = [...new Set([
    ...ledgerStructures.map((structure) => structure.category),
    ...ledgerPayments.map((fee) => fee.category),
  ])].map((category) => {
    const structure = ledgerStructures.find((item) => item.category === category);
    const due = structure
      ? Number(structure.amount || 0) * (structure.frequency === "মাসিক" ? Number(structure.installments || 12) : 1)
      : 0;
    const paid = ledgerPayments
      .filter((fee) => fee.category === category)
      .reduce((sum, fee) => sum + Number(fee.amount || 0), 0);
    return { category, due, paid, remaining: Math.max(0, due - paid), frequency: structure?.frequency || "—" };
  });
  const ledgerDue = ledgerRows.reduce((sum, row) => sum + row.due, 0);
  const ledgerPaid = ledgerRows.reduce((sum, row) => sum + row.paid, 0);
  const promotionCohort = data ? studentsOnRoll.filter((student) => (
    grades.includes(student.grade) &&
    (!student.academicYear || student.academicYear === promotionFromYear)
  )) : [];
  const printableDocumentStudents = printType === "admit"
    ? printableStudents
    : printStudentId
      ? printableStudents.filter((student) => student.id === printStudentId)
      : printableStudents;

  const authenticate = async (event) => {
    event.preventDefault();
    setAuthError("");
    setAuthNotice("");
    const form = new FormData(event.currentTarget);
    const name = String(form.get("name") || "").trim();
    const login = String(form.get("login") || "").trim().toLowerCase();
    const password = String(form.get("password") || "");
    const username = login;

    if (cloudEnabled) {
      const slug = String(form.get("schoolSlug") || "").trim().toLowerCase();
      if (!/^[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])$/.test(slug) || !login || password.length < 8) {
        setAuthError("সঠিক স্কুল slug, ইমেইল/শিক্ষক ইউজারনেম এবং অন্তত ৮ অক্ষরের পাসওয়ার্ড দিন।");
        return;
      }
      try {
        const { signInTenant } = await import("./cloud.js");
        const result = await signInTenant({ slug, login, password });
        const loaded = {
          ...createInitialState(),
          ...result.state,
          users: Array.isArray(result.state.users) ? result.state.users : [],
          fees: Array.isArray(result.state.fees) ? result.state.fees : [],
          gradeSubjects: normalizeGradeSubjects(result.state.gradeSubjects),
          exams: Array.isArray(result.state.exams) ? result.state.exams.map(normalizeExam) : [],
          homework: Array.isArray(result.state.homework) ? result.state.homework : [],
          promotions: Array.isArray(result.state.promotions) ? result.state.promotions : [],
        };
        dataRef.current = loaded;
        setData(loaded);
        setCloudTenant(result.tenant);
        setSessionUser(result.member);
        setPromotionFromYear(loaded.school.academicYear || String(new Date().getFullYear()));
        setPromotionToYear(String(Number(loaded.school.academicYear || new Date().getFullYear()) + 1));
        setSaveStatus("saved");
      } catch (error) {
        console.error("ক্লাউড লগইন ব্যর্থ:", error);
        setAuthError(error.message || "লগইন সম্পন্ন করা যায়নি।");
      }
      return;
    }
    if (!/^[a-z0-9._-]{3,32}$/.test(username) || password.length < 8 || (data.users.length === 0 && !name)) {
      setAuthError("ইংরেজি অক্ষরে ৩–৩২ অক্ষরের ইউজারনেম এবং অন্তত ৮ অক্ষরের পাসওয়ার্ড দিন।");
      return;
    }
    try {
      if (data.users.length === 0) {
        const account = await createAccount({ name, username, password, role: "admin" });
        await persist({ ...dataRef.current, users: [account] });
        setSessionUser({ id: account.id, name: account.name, username: account.username, role: account.role });
      } else {
        const account = data.users.find((user) => user.username === username);
        if (!account || !(await verifyAccount(account, password))) {
          setAuthError("ব্যবহারকারীর নাম অথবা পাসওয়ার্ড সঠিক নয়।");
          return;
        }
        setSessionUser({ id: account.id, name: account.name, username: account.username, role: account.role });
      }
    } catch (error) {
      console.error("লগইন সম্পন্ন করা যায়নি:", error);
      setAuthError(error.message || "লগইন সম্পন্ন করা যায়নি।");
    }
  };

  const registerTenant = async (event) => {
    event.preventDefault();
    setAuthError("");
    setAuthNotice("");
    const form = new FormData(event.currentTarget);
    const slug = String(form.get("schoolSlug") || "").trim().toLowerCase();
    const schoolName = String(form.get("schoolName") || "").trim();
    const name = String(form.get("name") || "").trim();
    const email = String(form.get("email") || "").trim().toLowerCase();
    const password = String(form.get("password") || "");
    if (!/^[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])$/.test(slug) || !schoolName || !name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || (!pendingTenantSignup && password.length < 8)) {
      setAuthError("সঠিক স্কুল slug, বিদ্যালয় ও অ্যাডমিনের নাম, বৈধ ইমেইল এবং অন্তত ৮ অক্ষরের পাসওয়ার্ড দিন।");
      return;
    }
    try {
      const { beginTenantSignup, completeTenantSignup } = await import("./cloud.js");
      if (pendingTenantSignup) {
        if (email !== pendingTenantSignup.email) {
          throw new Error("যে ইমেইলে verification পাঠানো হয়েছে, সেই ইমেইলটি ব্যবহার করুন।");
        }
        await completeTenantSignup({ slug, schoolName, name, email });
        localStorage.removeItem("schoolPendingSignup");
        setPendingTenantSignup(null);
        setAuthNotice("ইমেইল যাচাই হয়েছে এবং আবেদন জমা হয়েছে। সুপার অ্যাডমিন সক্রিয় করলে লগইন করতে পারবেন।");
        return true;
      }
      await beginTenantSignup({ slug, schoolName, name, email, password });
      const pending = { slug, schoolName, name, email };
      localStorage.setItem("schoolPendingSignup", JSON.stringify(pending));
      setPendingTenantSignup(pending);
      setAuthNotice(`যাচাই লিংক ${email}-এ পাঠানো হয়েছে। ইমেইল যাচাই করে নিচের বোতামে চাপ দিয়ে আবেদন জমা দিন।`);
      return false;
    } catch (error) {
      console.error("অনলাইন বিদ্যালয় তৈরি ব্যর্থ:", error);
      setAuthError(error.message || "বিদ্যালয়ের নিবন্ধন সম্পন্ন করা যায়নি।");
      return false;
    }
  };

  const resendTenantVerificationEmail = async () => {
    setAuthError("");
    setAuthNotice("");
    try {
      const { resendTenantVerification } = await import("./cloud.js");
      const sent = await resendTenantVerification();
      setAuthNotice(sent ? "যাচাই ইমেইলটি আবার পাঠানো হয়েছে।" : "ইমেইলটি ইতিমধ্যে যাচাই হয়েছে। আবেদন পাঠানোর বোতামে চাপ দিন।");
    } catch (error) {
      console.error("ইমেইল verification আবার পাঠানো যায়নি:", error);
      setAuthError(error.message || "যাচাই ইমেইল পাঠানো যায়নি।");
    }
  };

  const resetTenantPassword = async (email) => {
    setAuthError("");
    setAuthNotice("");
    if (!email || !email.includes("@")) {
      setAuthError("পাসওয়ার্ড রিসেটের জন্য owner অ্যাডমিনের ইমেইল দিন।");
      return;
    }
    try {
      const { sendTenantPasswordReset } = await import("./cloud.js");
      await sendTenantPasswordReset(email);
      setAuthNotice("পাসওয়ার্ড রিসেট লিংক ইমেইলে পাঠানো হয়েছে।");
    } catch (error) {
      console.error("পাসওয়ার্ড রিসেট ইমেইল পাঠানো যায়নি:", error);
      setAuthError(error.message || "পাসওয়ার্ড রিসেট ইমেইল পাঠানো যায়নি।");
    }
  };

  const authenticateSuperAdmin = async (event) => {
    event.preventDefault();
    setAuthError("");
    setAuthNotice("");
    const form = new FormData(event.currentTarget);
    const email = String(form.get("superAdminEmail") || "").trim();
    const password = String(form.get("password") || "");
    try {
      const { listTenantRequests, signInSuperAdmin } = await import("./cloud.js");
      const result = await signInSuperAdmin({ email, password });
      setTenantRequests(await listTenantRequests());
      setSuperAdminSession(result);
    } catch (error) {
      try {
        const { signOutTenant } = await import("./cloud.js");
        await signOutTenant();
      } catch (signOutError) {
        console.error("ব্যর্থ সুপার অ্যাডমিন লগইনের পর লগআউট সম্পন্ন হয়নি:", signOutError);
      }
      console.error("সুপার অ্যাডমিন লগইন ব্যর্থ:", error);
      setAuthError(error.message || "সুপার অ্যাডমিন লগইন সম্পন্ন করা যায়নি।");
    }
  };

  const refreshTenantRequests = async () => {
    try {
      const { listTenantRequests } = await import("./cloud.js");
      setTenantRequests(await listTenantRequests());
      setApprovalError("");
    } catch (error) {
      console.error("স্কুল নিবন্ধনের আবেদন লোড করা যায়নি:", error);
      setApprovalError(error.message || "আবেদনগুলো লোড করা যায়নি।");
    }
  };

  const reviewTenantRequest = async (slug, approve, subscriptionEndsOn) => {
    setApprovalError("");
    try {
      const { approveTenantRequest, rejectTenantRequest } = await import("./cloud.js");
      await (approve ? approveTenantRequest(slug, subscriptionEndsOn) : rejectTenantRequest(slug));
      await refreshTenantRequests();
    } catch (error) {
      console.error("স্কুল নিবন্ধনের আবেদন পর্যালোচনা ব্যর্থ:", error);
      setApprovalError(error.message || "আবেদন পর্যালোচনা করা যায়নি।");
    }
  };

  const logoutSuperAdmin = async () => {
    try {
      const { signOutTenant } = await import("./cloud.js");
      await signOutTenant();
      setSuperAdminSession(null);
      setTenantRequests([]);
    } catch (error) {
      console.error("সুপার অ্যাডমিন লগআউট ব্যর্থ:", error);
      setApprovalError(`লগআউট সম্পন্ন করা যায়নি: ${error.message}`);
    }
  };

  const logout = async () => {
    try {
      if (cloudEnabled) {
        const { signOutTenant } = await import("./cloud.js");
        await signOutTenant();
      }
    } catch (error) {
      console.error("লগআউট সম্পন্ন করা যায়নি:", error);
      setNotice(`লগআউট সম্পন্ন করা যায়নি: ${error.message}`);
      return;
    }
    setSessionUser(null);
    setCloudTenant(null);
    setActiveTab("dashboard");
    if (cloudEnabled) {
      const initial = createInitialState();
      dataRef.current = initial;
      setData(initial);
      setSaveStatus("saved");
    }
  };

  const createTeacherAccount = async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const name = String(form.get("name") || "").trim();
    const username = String(form.get("username") || "").trim().toLowerCase();
    const password = String(form.get("password") || "");
    if (!name || !/^[a-z0-9._-]{3,32}$/.test(username) || password.length < 8) {
      setNotice("নাম, ৩–৩২ অক্ষরের ইংরেজি ইউজারনেম এবং অন্তত ৮ অক্ষরের পাসওয়ার্ড দিন।");
      return;
    }
    if (dataRef.current.users.some((user) => user.username === username)) {
      setNotice("এই ইউজারনেমটি আগে থেকেই আছে।");
      return;
    }
    try {
      if (cloudEnabled) {
        const { createTenantMember } = await import("./cloud.js");
        const member = await createTenantMember({
          slug: cloudTenant.slug,
          name,
          username,
          password,
        });
        update((previous) => ({ ...previous, users: [...previous.users, member] }));
        setAccountForm(false);
        setNotice("শিক্ষকের অনলাইন লগইন অ্যাকাউন্ট তৈরি হয়েছে।");
        return;
      }
      const account = await createAccount({ name, username, password, role: "teacher" });
      update((previous) => ({ ...previous, users: [...previous.users, account] }));
      setAccountForm(false);
      setNotice("শিক্ষকের লগইন অ্যাকাউন্ট তৈরি হয়েছে।");
    } catch (error) {
      console.error("শিক্ষক অ্যাকাউন্ট তৈরি করা যায়নি:", error);
      setNotice(error.message || "শিক্ষক অ্যাকাউন্ট তৈরি করা যায়নি।");
    }
  };

  const removeTeacherAccount = async (user) => {
    const confirmation = cloudEnabled
      ? `${user.name} এর এই স্কুলে প্রবেশাধিকার বাতিল করবেন? Firebase Authentication account বহাল থাকবে, তবে স্কুলের membership না থাকায় এই স্কুলে লগইন করতে পারবে না।`
      : `${user.name} এর লগইন অ্যাকাউন্ট মুছবেন?`;
    if (!window.confirm(confirmation)) return;
    try {
      if (cloudEnabled) {
        const { deleteTenantMember } = await import("./cloud.js");
        await deleteTenantMember(cloudTenant.slug, user.uid || user.id);
      }
      update((previous) => ({ ...previous, users: previous.users.filter((item) => (item.uid || item.id) !== (user.uid || user.id)) }));
    } catch (error) {
      console.error("শিক্ষক অ্যাকাউন্ট সরানো যায়নি:", error);
      setNotice(`শিক্ষক অ্যাকাউন্ট সরানো যায়নি: ${error.message}`);
    }
  };

  const resetTeacherPassword = async (user) => {
    if (!cloudEnabled) {
      setNotice("অফলাইন মোডে পাসওয়ার্ড অ্যাকাউন্ট তথ্য থেকে সরাসরি বদলানো যায় না।");
      return;
    }
    const newPassword = window.prompt(`${user.name}-এর নতুন পাসওয়ার্ড দিন (কমপক্ষে ৮ অক্ষর):`);
    if (!newPassword) return;
    if (newPassword.length < 8) {
      setNotice("নতুন পাসওয়ার্ড কমপক্ষে ৮ অক্ষরের হতে হবে।");
      return;
    }
    try {
      const { resetTenantMemberPassword } = await import("./cloud.js");
      await resetTenantMemberPassword({
        slug: cloudTenant.slug,
        uid: user.uid || user.id,
        newPassword,
      });
      setNotice(`${user.name}-এর পাসওয়ার্ড নিরাপদভাবে পরিবর্তন করা হয়েছে।`);
    } catch (error) {
      console.error("শিক্ষকের পাসওয়ার্ড বদলানো যায়নি:", error);
      setNotice(error.message || "শিক্ষকের পাসওয়ার্ড বদলানো যায়নি।");
    }
  };

  const saveStudent = (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const student = Object.fromEntries(form.entries());
    if (!student.name.trim() || !student.roll.trim()) {
      setNotice("শিক্ষার্থীর নাম ও রোল অবশ্যই দিতে হবে।");
      return;
    }
    const isEditing = Boolean(studentForm?.id);
    const record = {
      ...student,
      academicYear: student.academicYear || dataRef.current.school.academicYear,
      id: studentForm?.id || makeId(),
      status: student.status || "সক্রিয়",
    };
    update((previous) => ({
      ...previous,
      students: isEditing
        ? previous.students.map((item) => item.id === record.id ? record : item)
        : [...previous.students, record],
    }));
    setStudentForm(null);
    setNotice(isEditing ? "শিক্ষার্থীর তথ্য হালনাগাদ হয়েছে।" : "নতুন শিক্ষার্থী যোগ হয়েছে।");
  };

  const editStudent = (student) => setStudentForm(student);
  const removeStudent = (student) => {
    if (!window.confirm(`${student.name} - এই শিক্ষার্থীর তথ্য মুছে ফেলবেন?`)) return;
    update((previous) => ({
      ...previous,
      students: previous.students.filter((item) => item.id !== student.id),
    }));
  };

  const exportStudentsCsv = () => {
    downloadCsv(`students-${today()}.csv`, studentCsvRows(dataRef.current.students));
    setNotice("শিক্ষার্থী তালিকার CSV ফাইল ডাউনলোড হয়েছে।");
  };

  const downloadStudentCsvTemplate = () => {
    downloadCsv("student-import-template.csv", [studentCsvFields.map(([, label]) => label)]);
    setNotice("শিক্ষার্থী CSV টেমপ্লেট ডাউনলোড হয়েছে।");
  };

  const importStudentsCsv = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    setCsvError("");
    if (!file) return;
    try {
      const rows = parseCsv(await file.text());
      if (rows.length < 2) throw new Error("CSV ফাইলে শিরোনাম ও অন্তত একটি শিক্ষার্থী-সারি থাকতে হবে।");
      const headers = rows[0].map((header) => csvHeaderAliases.get(header.trim().toLowerCase()));
      if (!headers.includes("name") || !headers.includes("roll")) {
        throw new Error("CSV-তে নাম ও রোল কলাম থাকতে হবে। শিক্ষার্থী CSV টেমপ্লেট ব্যবহার করুন।");
      }
      const imported = rows.slice(1).map((row, index) => {
        const student = {};
        headers.forEach((key, column) => {
          if (key) student[key] = String(row[column] || "").trim();
        });
        if (!student.name || !student.roll) {
          throw new Error(`CSV-এর ${index + 2} নম্বর সারিতে নাম অথবা রোল নেই।`);
        }
        return { ...student, grade: student.grade || "১ম", status: student.status || "সক্রিয়" };
      });
      if (!window.confirm(`${imported.length} জন শিক্ষার্থী CSV থেকে যোগ/হালনাগাদ হবে। চালিয়ে যাবেন?`)) return;
      update((previous) => {
        const students = [...previous.students];
        let added = 0;
        let updated = 0;
        imported.forEach((student) => {
          const match = students.findIndex((existing) => (
            (student.studentId && existing.studentId === student.studentId) ||
            (existing.roll === student.roll && (existing.grade || "১ম") === student.grade)
          ));
          if (match < 0) {
            students.push({ ...student, id: makeId() });
            added += 1;
          } else {
            students[match] = { ...students[match], ...student };
            updated += 1;
          }
        });
        setNotice(`CSV সম্পন্ন: ${added} জন যোগ, ${updated} জন হালনাগাদ।`);
        return { ...previous, students };
      });
    } catch (error) {
      console.error("শিক্ষার্থী CSV আমদানি ব্যর্থ:", error);
      setCsvError(error.message || "CSV ফাইল পড়া যায়নি।");
    }
  };

  const saveFee = (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const studentId = String(form.get("studentId") || "");
    const academicYear = String(form.get("academicYear") || feeYear);
    const category = String(form.get("category") || "").trim();
    const amount = Number(form.get("amount"));
    const student = dataRef.current.students.find((item) => item.id === studentId);
    const grade = student && (studentGradeForYear(student, academicYear, dataRef.current.promotions) || student.grade);
    const structure = dataRef.current.feeStructures.find((item) => (
      item.academicYear === academicYear && item.grade === grade && item.category === category
    ));
    const month = String(form.get("month") || "");
    if (!student || !structure || !Number.isFinite(amount) || amount <= 0) {
      setNotice("শিক্ষার্থী, সেটআপ করা ফির খাত এবং শূন্যের বেশি টাকার পরিমাণ নির্বাচন করুন।");
      return;
    }
    if (structure.frequency === "মাসিক" && !month) {
      setNotice("মাসিক ফি জমার জন্য মাস নির্বাচন করুন।");
      return;
    }
    const feeId = makeId();
    const fee = {
      id: feeId,
      receiptNo: `R-${today().replaceAll("-", "")}-${feeId.slice(-6).toUpperCase()}`,
      studentId,
      academicYear,
      category,
      amount,
      date: String(form.get("date") || today()),
      month,
      note: String(form.get("note") || "").trim(),
    };
    update((previous) => ({ ...previous, fees: [fee, ...previous.fees] }));
    setFeeForm(false);
    setFeeStudentId("");
    setNotice(`ফি জমা হয়েছে। রসিদ নম্বর ${fee.receiptNo}`);
  };

  const saveFeeStructure = (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const academicYear = String(form.get("academicYear") || "").trim();
    const grade = String(form.get("grade") || "");
    const category = String(form.get("category") || "");
    const frequency = String(form.get("frequency") || "বার্ষিক");
    const amount = Number(form.get("amount"));
    const installments = frequency === "মাসিক" ? Number(form.get("installments")) : 1;
    if (!/^\d{4}$/.test(academicYear) || !grades.includes(grade) || !feeCategories.includes(category) ||
      !Number.isFinite(amount) || amount <= 0 ||
      (frequency === "মাসিক" && (!Number.isInteger(installments) || installments < 1 || installments > 12))) {
      setNotice("শিক্ষাবর্ষ, শ্রেণি, ফির খাত এবং সঠিক ফি/কিস্তির তথ্য দিন।");
      return;
    }
    if (dataRef.current.feeStructures.some((item) => item.academicYear === academicYear && item.grade === grade && item.category === category)) {
      setNotice("এই শিক্ষাবর্ষে এই শ্রেণির ফির খাতটি আগে থেকেই সেটআপ করা আছে।");
      return;
    }
    update((previous) => ({
      ...previous,
      feeStructures: [{
        id: makeId(),
        academicYear,
        grade,
        category,
        frequency,
        amount,
        installments,
      }, ...previous.feeStructures],
    }));
    setFeeYear(academicYear);
    setFeeSetupForm(false);
    setNotice(`${academicYear} শিক্ষাবর্ষের ${grade} শ্রেণির ${category} সেটআপ হয়েছে।`);
  };

  const exportFeesCsv = () => {
    const records = dataRef.current.fees;
    downloadCsv(`fee-collection-${today()}.csv`, [
      ["রসিদ নম্বর", "শিক্ষাবর্ষ", "তারিখ", "শিক্ষার্থী", "রোল", "শ্রেণি", "ফির বিবরণ", "মাস", "টাকা", "মন্তব্য"],
      ...records.map((fee) => {
        const student = dataRef.current.students.find((item) => item.id === fee.studentId);
        return [fee.receiptNo, feeAcademicYear(fee), fee.date, student?.name || "মুছে ফেলা শিক্ষার্থী", student?.roll || "", student?.grade || "", fee.category, fee.month, fee.amount, fee.note];
      }),
    ]);
    setNotice("ফি সংগ্রহের CSV ডাউনলোড হয়েছে।");
  };

  const getAttendanceReport = () => {
    if (!data || reportStart > reportEnd) return [];
    const reportStudents = studentsOnRoll.filter((student) => reportGrade === "সব শ্রেণি" || student.grade === reportGrade);
    return reportStudents.map((student) => {
      const counts = { উপস্থিত: 0, অনুপস্থিত: 0, ছুটি: 0 };
      Object.entries(data.attendance).forEach(([date, records]) => {
        if (date >= reportStart && date <= reportEnd && counts[records[student.id]] !== undefined) {
          counts[records[student.id]] += 1;
        }
      });
      const recorded = counts.উপস্থিত + counts.অনুপস্থিত + counts.ছুটি;
      return { student, ...counts, recorded, rate: recorded ? Math.round((counts.উপস্থিত / recorded) * 100) : 0 };
    }).filter((row) => row.recorded > 0);
  };

  const exportAttendanceCsv = () => {
    const rows = getAttendanceReport();
    downloadCsv(`attendance-${reportStart}-to-${reportEnd}.csv`, [
      ["রোল", "শিক্ষার্থীর নাম", "শ্রেণি", "উপস্থিত", "অনুপস্থিত", "ছুটি", "উপস্থিতি হার"],
      ...rows.map(({ student, উপস্থিত, অনুপস্থিত, ছুটি, rate }) => [student.roll, student.name, student.grade, উপস্থিত, অনুপস্থিত, ছুটি, `${rate}%`]),
    ]);
    setNotice("উপস্থিতি রিপোর্ট CSV ডাউনলোড হয়েছে।");
  };

  const saveStaff = (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const values = Object.fromEntries(form.entries());
    if (!values.name.trim()) {
      setNotice("শিক্ষক/কর্মচারীর নাম অবশ্যই দিতে হবে।");
      return;
    }
    const isEditing = Boolean(staffForm?.id);
    const record = { ...values, id: staffForm?.id || makeId() };
    update((previous) => ({
      ...previous,
      staff: isEditing
        ? previous.staff.map((item) => item.id === record.id ? record : item)
        : [...previous.staff, record],
    }));
    setStaffForm(null);
    setNotice(isEditing ? "কর্মীর তথ্য হালনাগাদ হয়েছে।" : "নতুন কর্মী যোগ হয়েছে।");
  };

  const saveAttendance = (studentId, status) => update((previous) => ({
    ...previous,
    attendance: {
      ...previous.attendance,
      [selectedDate]: { ...(previous.attendance[selectedDate] || {}), [studentId]: status },
    },
  }));

  const saveExam = (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const grade = String(form.get("grade") || examDraftGrade);
    const type = String(form.get("type") || examDraftType);
    const year = String(form.get("year") || new Date().getFullYear());
    const month = String(form.get("month") || "");
    const name = type === "মাসিক পরীক্ষা" ? `মাসিক পরীক্ষা${month ? ` - ${month}` : ""}` : type;
    const configuredSubjects = (dataRef.current.gradeSubjects[grade] || []).map((subject) => ({
      ...subject,
      continuousMax: Number(form.get(`continuous-${subject.id}`)),
      terminalMax: Number(form.get(`terminal-${subject.id}`)),
    }));
    if (!configuredSubjects.length) {
      setNotice(`${grade} শ্রেণির জন্য আগে বিষয় সেটআপ করুন।`);
      return;
    }
    if (configuredSubjects.some((subject) => (
      !Number.isFinite(subject.continuousMax) ||
      !Number.isFinite(subject.terminalMax) ||
      subject.continuousMax < 0 ||
      subject.terminalMax < 0 ||
      subject.continuousMax + subject.terminalMax <= 0
    ))) {
      setNotice("প্রতিটি বিষয়ের ধারাবাহিক ও প্রান্তিক পূর্ণমান ০ বা তার বেশি দিন এবং মোট পূর্ণমান ০-এর বেশি রাখুন।");
      return;
    }
    if (type === "মাসিক পরীক্ষা" && !month) {
      setNotice("মাসিক পরীক্ষার মাস নির্বাচন করুন।");
      return;
    }
    if (dataRef.current.exams.some((exam) => exam.grade === grade && exam.type === type && exam.year === year && (type !== "মাসিক পরীক্ষা" || exam.month === month))) {
      setNotice("এই শ্রেণি ও শিক্ষাবর্ষের এই পরীক্ষা আগে থেকেই সেটআপ করা হয়েছে।");
      return;
    }
    const examRoster = activeStudents(dataRef.current.students)
      .filter((student) => student.grade === grade)
      .map((student) => student.id);
    const exam = {
      id: makeId(),
      name,
      type,
      month: type === "মাসিক পরীক্ষা" ? month : "",
      year,
      grade,
      date: String(form.get("date") || ""),
      subjects: configuredSubjects,
      marks: {},
      studentIds: examRoster.length ? examRoster : null,
    };
    update((previous) => ({ ...previous, exams: [...previous.exams, exam] }));
    setSelectedExam(exam.id);
    setSelectedGrade(exam.grade);
    setExamForm(false);
    setNotice("পরীক্ষার সেটআপ তৈরি হয়েছে। প্রতিটি বিষয়ের ধারাবাহিক ও প্রান্তিক মূল্যায়নের নম্বর আলাদাভাবে দিতে পারবেন।");
  };

  const updateMark = (examId, studentId, subjectId, part, value) => {
    const exam = dataRef.current.exams.find((item) => item.id === examId);
    const subject = exam?.subjects.find((item) => item.id === subjectId);
    if (!subject) return;
    const maximum = part === "continuous" ? subject.continuousMax : subject.terminalMax;
    const parsed = value === "" ? "" : Number(value);
    if (parsed !== "" && (!Number.isFinite(parsed) || parsed < 0 || parsed > maximum)) {
      setNotice(`${subject.name} বিষয়ে নম্বর ০ থেকে ${maximum} এর মধ্যে হতে হবে।`);
      return;
    }
    update((previous) => ({
      ...previous,
      exams: previous.exams.map((exam) => exam.id !== examId ? exam : ({
        ...exam,
        marks: {
          ...exam.marks,
          [studentId]: {
            ...(exam.marks[studentId] || {}),
            [subjectId]: { ...(exam.marks[studentId]?.[subjectId] || {}), [part]: parsed },
          },
        },
      })),
    }));
  };

  const addGradeSubject = (event) => {
    event.preventDefault();
    const name = String(new FormData(event.currentTarget).get("subjectName") || "").trim();
    if (!name) return;
    if ((dataRef.current.gradeSubjects[subjectDraftGrade] || []).some((subject) => subject.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
      setNotice("এই শ্রেণির বিষয় তালিকায় নামটি আগে থেকেই আছে।");
      return;
    }
    update((previous) => ({
      ...previous,
      gradeSubjects: {
        ...previous.gradeSubjects,
        [subjectDraftGrade]: [...(previous.gradeSubjects[subjectDraftGrade] || []), { id: makeId(), name }],
      },
    }));
    event.currentTarget.reset();
    setNotice(`${subjectDraftGrade} শ্রেণিতে ${name} বিষয় যোগ হয়েছে।`);
  };

  const renameGradeSubject = (grade, subjectId, name) => {
    const trimmedName = name.trim();
    if (!trimmedName) return;
    if (dataRef.current.gradeSubjects[grade].some((subject) => subject.id !== subjectId && subject.name.toLocaleLowerCase() === trimmedName.toLocaleLowerCase())) {
      setNotice("এই শ্রেণির অন্য একটি বিষয়ের নামের সঙ্গে এটি মিলে গেছে।");
      return;
    }
    update((previous) => ({
      ...previous,
      gradeSubjects: {
        ...previous.gradeSubjects,
        [grade]: previous.gradeSubjects[grade].map((subject) => subject.id === subjectId ? { ...subject, name: trimmedName } : subject),
      },
    }));
  };

  const removeGradeSubject = (grade, subject) => {
    if (!window.confirm(`${grade} শ্রেণির “${subject.name}” বিষয়টি বিষয় তালিকা থেকে সরাবেন? আগে তৈরি পরীক্ষায় এর নম্বরের কাঠামো অপরিবর্তিত থাকবে।`)) return;
    update((previous) => ({
      ...previous,
      gradeSubjects: {
        ...previous.gradeSubjects,
        [grade]: previous.gradeSubjects[grade].filter((item) => item.id !== subject.id),
      },
    }));
  };

  const saveHomework = (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const grade = String(form.get("grade") || "");
    const title = String(form.get("title") || "").trim();
    const subject = String(form.get("subject") || "").trim();
    const roster = activeStudents(dataRef.current.students).filter((student) => student.grade === grade);
    if (!title || !subject || !roster.length) {
      setNotice(!roster.length ? `${grade} শ্রেণিতে কোনো সক্রিয় শিক্ষার্থী নেই।` : "বাড়ির কাজের শিরোনাম ও বিষয় দিন।");
      return;
    }
    const homework = {
      id: makeId(),
      grade,
      title,
      subject,
      description: String(form.get("description") || "").trim(),
      assignedDate: String(form.get("assignedDate") || today()),
      dueDate: String(form.get("dueDate") || ""),
      teacher: String(form.get("teacher") || sessionUser.name),
      students: Object.fromEntries(roster.map((student) => [student.id, {
        status: "বাকি",
        note: "",
        name: student.name,
        roll: student.roll,
      }])),
    };
    update((previous) => ({ ...previous, homework: [homework, ...previous.homework] }));
    setHomeworkForm(false);
    setNotice(`${grade} শ্রেণির ${roster.length} জন শিক্ষার্থীকে বাড়ির কাজ দেওয়া হয়েছে।`);
  };

  const updateHomeworkStatus = (homeworkId, studentId, status) => update((previous) => ({
    ...previous,
    homework: previous.homework.map((item) => item.id !== homeworkId ? item : ({
      ...item,
      students: {
        ...item.students,
        [studentId]: { ...(item.students[studentId] || {}), status },
      },
    })),
  }));

  const promoteStudents = (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const fromYear = String(form.get("fromYear") || "");
    const toYear = String(form.get("toYear") || "");
    const cohort = activeStudents(dataRef.current.students).filter((student) => (
      grades.includes(student.grade) &&
      (!student.academicYear || student.academicYear === fromYear)
    ));
    if (!/^\d{4}$/.test(fromYear) || !/^\d{4}$/.test(toYear) || Number(toYear) <= Number(fromYear)) {
      setNotice("প্রমোশনের শিক্ষাবর্ষ আগের শিক্ষাবর্ষের চেয়ে পরের বছর হতে হবে।");
      return;
    }
    if (!cohort.length) {
      setNotice(`${fromYear} শিক্ষাবর্ষে প্রমোশনের জন্য কোনো সক্রিয় শিক্ষার্থী পাওয়া যায়নি।`);
      return;
    }
    if (dataRef.current.promotions.some((promotion) => promotion.fromYear === fromYear && promotion.toYear === toYear)) {
      setNotice("এই শিক্ষাবর্ষের প্রমোশন আগে সম্পন্ন হয়েছে।");
      return;
    }
    const countsByGrade = Object.fromEntries(grades.map((grade) => [grade, cohort.filter((student) => student.grade === grade).length]));
    const summary = grades.map((grade) => `${grade}: ${countsByGrade[grade]} জন → ${nextGrade(grade) || "স্নাতক"}`).join("\n");
    if (!window.confirm(`${fromYear} থেকে ${toYear} শিক্ষাবর্ষে সব শ্রেণির ${cohort.length} জনকে পরবর্তী শ্রেণিতে প্রমোশন দেবেন?\n\n${summary}`)) return;
    const studentIds = new Set(cohort.map((student) => student.id));
    const promotions = grades.filter((grade) => countsByGrade[grade] > 0).map((fromGrade) => ({
      id: makeId(),
      fromGrade,
      toGrade: nextGrade(fromGrade) || "স্নাতক",
      fromYear,
      toYear,
      date: today(),
      studentIds: cohort.filter((student) => student.grade === fromGrade).map((student) => student.id),
    }));
    update((previous) => ({
      ...previous,
      school: { ...previous.school, academicYear: toYear },
      students: previous.students.map((student) => !studentIds.has(student.id) ? student : ({
        ...student,
        grade: nextGrade(student.grade) || student.grade,
        academicYear: toYear,
        status: nextGrade(student.grade) ? student.status : "স্নাতক",
      })),
      promotions: [...promotions, ...previous.promotions],
    }));
    setPromotionFromYear(toYear);
    setPromotionToYear(String(Number(toYear) + 1));
    setNotice(`${cohort.length} জন শিক্ষার্থীর শ্রেণি পরিবর্তন হয়েছে; ${toYear} শিক্ষাবর্ষ সংরক্ষিত হয়েছে।`);
  };

  const saveNotice = (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const title = String(form.get("title") || "").trim();
    const body = String(form.get("body") || "").trim();
    if (!title || !body) {
      setNotice("নোটিশের শিরোনাম ও বিবরণ দিন।");
      return;
    }
    update((previous) => ({
      ...previous,
      notices: [{ id: makeId(), title, body, date: today() }, ...previous.notices],
    }));
    setNoticeForm(false);
    setNotice("নোটিশ প্রকাশিত হয়েছে।");
  };

  const saveChildSurvey = (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const record = {
      id: childSurveyForm?.id || makeId(),
      householdNumber: String(form.get("householdNumber") || "").trim(),
      villageName: String(form.get("villageName") || "").trim(),
      serialNumber: String(form.get("serialNumber") || "").trim(),
      childName: String(form.get("childName") || "").trim(),
      fatherName: String(form.get("fatherName") || "").trim(),
      motherName: String(form.get("motherName") || "").trim(),
      age: String(form.get("age") || ""),
      genderCode: String(form.get("genderCode") || ""),
      grade: String(form.get("grade") || "").trim(),
      schoolName: String(form.get("schoolName") || "").trim(),
      specialNeeds: String(form.get("specialNeeds") || "").trim(),
      attendsRegularly: String(form.get("attendsRegularly") || ""),
      playLearningInterest: String(form.get("playLearningInterest") || ""),
      doesNotStudy: String(form.get("doesNotStudy") || ""),
      comments: String(form.get("comments") || "").trim(),
    };
    update((previous) => ({
      ...previous,
      childSurveys: childSurveyForm
        ? (previous.childSurveys || []).map((item) => item.id === childSurveyForm.id ? record : item)
        : [record, ...(previous.childSurveys || [])],
    }));
    setChildSurveyForm(null);
    setNotice(childSurveyForm ? "শিশু জরিপের তথ্য হালনাগাদ হয়েছে।" : "শিশু জরিপের তথ্য সংরক্ষিত হয়েছে।");
  };

  const exportBackup = () => {
    if (!data) return;
    const backup = { ...data, exportedAt: new Date().toISOString() };
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `school-backup-${today()}.json`;
    link.click();
    URL.revokeObjectURL(url);
    setNotice("ব্যাকআপ ফাইল ডাউনলোড হয়েছে। নিরাপদ স্থানে কপি করে রাখুন।");
  };

  const importBackup = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    setBackupError("");
    if (!file) return;
    try {
      const backup = JSON.parse(await file.text());
      if (!isValidBackup(backup)) throw new Error("এই ফাইলটি গ্রহণযোগ্য বিদ্যালয় ব্যাকআপ নয়।");
      if (!window.confirm(`${cloudEnabled ? "এই স্কুলের" : "বর্তমান ডিভাইসের"} সব তথ্য ব্যাকআপের তথ্য দিয়ে প্রতিস্থাপন হবে। চালিয়ে যাবেন?`)) return;
      const restored = {
        version: 1,
        school: { ...createInitialState().school, ...backup.school },
        students: backup.students,
        staff: backup.staff,
        users: cloudEnabled ? dataRef.current.users : (Array.isArray(backup.users) ? backup.users : []),
        gradeSubjects: normalizeGradeSubjects(backup.gradeSubjects),
        attendance: backup.attendance,
        exams: backup.exams.map(normalizeExam),
        childSurveys: Array.isArray(backup.childSurveys) ? backup.childSurveys : [],
        fees: Array.isArray(backup.fees) ? backup.fees : [],
        feeStructures: Array.isArray(backup.feeStructures) ? backup.feeStructures : [],
        notices: backup.notices,
        homework: Array.isArray(backup.homework) ? backup.homework : [],
        promotions: Array.isArray(backup.promotions) ? backup.promotions : [],
      };
      await persist(restored);
      if (!cloudEnabled) setSessionUser(null);
      setNotice("ব্যাকআপ থেকে তথ্য পুনরুদ্ধার হয়েছে।");
    } catch (error) {
      console.error("ব্যাকআপ পুনরুদ্ধার ব্যর্থ:", error);
      setBackupError(error.message || "ফাইলটি পড়া যায়নি।");
    }
  };

  const saveSchool = (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const school = Object.fromEntries(form.entries());
    update((previous) => ({ ...previous, school }));
    setNotice("বিদ্যালয়ের তথ্য সংরক্ষিত হয়েছে।");
  };

  const printPage = () => window.print();

  if (cloudConfigurationIncomplete) {
    return <main className="login-screen"><section className="login-card"><div className="login-mark"><ShieldCheck size={30} /></div><h1>Firebase সেটআপ অসম্পূর্ণ</h1><p>অনলাইন মোড চালুর জন্য Firebase API key, Auth domain, project ID এবং app ID—চারটি মানই পূরণ করে অ্যাপটি পুনরায় build/deploy করুন।</p></section></main>;
  }

  if (!data && saveStatus !== "error") {
    return <div className="loading-screen"><GraduationCap size={40} /><strong>বিদ্যালয় ব্যবস্থাপনা</strong><span>{cloudEnabled ? "অনলাইন সাইন-ইন প্রস্তুত হচ্ছে..." : "ডিভাইসের সংরক্ষিত তথ্য খোলা হচ্ছে..."}</span></div>;
  }
  if (!data) {
    return <div className="loading-screen"><ShieldCheck size={40} /><strong>তথ্যভান্ডার খোলা যায়নি</strong><p>{notice}</p><button className="button primary" onClick={() => window.location.reload()}><RotateCcw size={16} /> আবার চেষ্টা</button></div>;
  }
  if (superAdminSession) {
    return <SuperAdminPanel
      admin={superAdminSession}
      requests={tenantRequests}
      error={approvalError}
      onRefresh={refreshTenantRequests}
      onReview={reviewTenantRequest}
      onLogout={logoutSuperAdmin}
    />;
  }
  if (!sessionUser) {
    return <LoginScreen
      isSetup={data.users.length === 0}
      schoolName={data.school.name}
      error={authError}
      onSubmit={authenticate}
      onRegister={registerTenant}
      pendingSignup={pendingTenantSignup}
      onResendVerification={resendTenantVerificationEmail}
      onResetPassword={resetTenantPassword}
      onSuperAdminLogin={authenticateSuperAdmin}
      cloudMode={cloudEnabled}
      notice={authNotice}
      canInstall={Boolean(installPrompt)}
      onInstall={installApp}
    />;
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark"><GraduationCap size={26} /></div>
          <div><strong>{data.school.name || "বিদ্যালয় ব্যবস্থাপনা"}</strong><span>{cloudEnabled ? `অনলাইন · ${cloudTenant?.slug || ""}` : "অফলাইন স্কুল ম্যানেজমেন্ট"}</span></div>
        </div>
        <nav className="nav-list" aria-label="প্রধান মেনু">
          {navigation.filter(([key]) => key !== "accounts" || canManageAccounts).map(([key, label, Icon]) => (
            <button key={key} className={`nav-item ${activeTab === key ? "active" : ""}`} onClick={() => { setActiveTab(key); setSearch(""); }}>
              <Icon size={19} /><span>{label}</span>{activeTab === key && <ChevronRight size={16} className="nav-chevron" />}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="offline-card">{cloudEnabled ? <Cloud size={17} /> : <WifiOff size={17} />}<div><strong>{cloudEnabled ? "অনলাইন সিঙ্ক" : "সম্পূর্ণ অফলাইন"}</strong><span>{cloudEnabled ? "এই স্কুলের ক্লাউডে সংরক্ষিত" : "তথ্য এই ডিভাইসেই থাকে"}</span></div></div>
          <button className="nav-item backup-nav" onClick={exportBackup}><Download size={18} /><span>ব্যাকআপ ডাউনলোড</span></button>
        </div>
      </aside>

      <div className="main-column">
        <header className="topbar">
          <div className="mobile-brand"><GraduationCap size={22} /> বিদ্যালয়</div>
          <div className="top-title"><span>বিদ্যালয় ব্যবস্থাপনা</span><h1>{pageTitle}</h1></div>
          <div className="top-actions">
            {installPrompt && <button className="button quiet" onClick={installApp} title="অ্যাপ ইনস্টল করুন" aria-label="অ্যাপ ইনস্টল করুন"><Download size={17} /><span>অ্যাপ ইনস্টল</span></button>}
            <span className="signed-in-user"><UserRound size={14} />{sessionUser.name}</span>
            <span className={`save-indicator ${saveStatus}`}><span className="status-dot" />{saveStatus === "saving" ? "সংরক্ষণ হচ্ছে" : saveStatus === "queued" ? `Sync অপেক্ষা (${queuedSyncCount})` : saveStatus === "error" ? "সংরক্ষণে সমস্যা" : cloudEnabled ? "ক্লাউডে সংরক্ষিত" : "ডিভাইসে সংরক্ষিত"}</span>
            <button className="button quiet" onClick={exportBackup} title="ব্যাকআপ ডাউনলোড"><Download size={17} /><span>ব্যাকআপ</span></button>
            <label className="button quiet file-button" title="ব্যাকআপ পুনরুদ্ধার"><UploadIcon /><span>পুনরুদ্ধার</span><input type="file" accept=".json,application/json" onChange={importBackup} /></label>
            <button className="button quiet logout-button" onClick={logout} title="লগআউট"><LogOut size={16} /><span>লগআউট</span></button>
          </div>
        </header>

        {notice && <div className="toast" role="status"><Check size={16} /><span>{notice}</span><button aria-label="বার্তা বন্ধ" onClick={() => setNotice("")}><X size={16} /></button></div>}
        {backupError && <div className="toast error-toast" role="alert"><ShieldCheck size={16} /><span>ব্যাকআপ ত্রুটি: {backupError}</span><button aria-label="বার্তা বন্ধ" onClick={() => setBackupError("")}><X size={16} /></button></div>}

        <main className="content">
          {activeTab === "dashboard" && (
            <>
              <section className="welcome-panel">
                <div><span className="eyebrow">বিদ্যালয়ের সারসংক্ষেপ</span><h2>{data.school.name || "আপনার বিদ্যালয়ে স্বাগতম"}</h2><p>{data.school.address || "প্রথমে বিদ্যালয়ের তথ্য পাতায় নাম ও পরিচিতি যোগ করুন।"}</p></div>
                <div className="welcome-art"><GraduationCap size={58} /></div>
              </section>
              <section className="stat-grid">
                <StatCard icon={Users} label="সক্রিয় শিক্ষার্থী" value={studentsOnRoll.length} tone="green" />
                <StatCard icon={BriefcaseBusiness} label="শিক্ষক ও কর্মচারী" value={data.staff.length} tone="blue" />
                <StatCard icon={ClipboardCheck} label="আজ উপস্থিত" value={Object.values(currentAttendance).filter((value) => value === "উপস্থিত").length} tone="amber" />
                <StatCard icon={Award} label="পরীক্ষা" value={data.exams.length} tone="violet" />
              </section>
              <section className="panel class-overview">
                <div className="panel-heading"><div><h3>শ্রেণিভিত্তিক শিক্ষার্থী</h3><p>সক্রিয় শিক্ষার্থীদের শ্রেণি অনুযায়ী সারসংক্ষেপ</p></div><button className="text-button" onClick={() => setActiveTab("students")}>তালিকা খুলুন</button></div>
                <div className="class-grid">{grades.map((grade) => {
                  const count = studentsOnRoll.filter((student) => student.grade === grade).length;
                  const boys = studentsOnRoll.filter((student) => student.grade === grade && student.gender === "ছেলে").length;
                  const girls = studentsOnRoll.filter((student) => student.grade === grade && student.gender === "মেয়ে").length;
                  const width = studentsOnRoll.length ? Math.max(0, count / Math.max(...grades.map((item) => studentsOnRoll.filter((student) => student.grade === item).length), 1) * 100) : 0;
                  return <button className="class-stat" key={grade} onClick={() => { setSelectedGrade(grade); setSearch(""); setActiveTab("students"); }}>
                    <div><strong>{grade}</strong><b>{count}</b></div>
                    <div className="class-progress"><span style={{ width: `${width}%` }} /></div>
                    <small>ছেলে {boys} · মেয়ে {girls}</small>
                  </button>;
                })}</div>
                <div className="table-wrap gender-summary-wrap"><table className="gender-summary-table"><thead><tr><th>শ্রেণি</th><th>ছেলে</th><th>মেয়ে</th><th>অন্যান্য / উল্লেখ নেই</th><th>মোট</th></tr></thead><tbody>
                  {grades.map((grade) => {
                    const roster = studentsOnRoll.filter((student) => student.grade === grade);
                    const boys = roster.filter((student) => student.gender === "ছেলে").length;
                    const girls = roster.filter((student) => student.gender === "মেয়ে").length;
                    return <tr key={grade}><td><strong>{grade}</strong></td><td>{boys}</td><td>{girls}</td><td>{roster.length - boys - girls}</td><td className="total-cell">{roster.length}</td></tr>;
                  })}
                  <tr className="summary-total-row"><th>সর্বমোট</th><td>{studentsOnRoll.filter((student) => student.gender === "ছেলে").length}</td><td>{studentsOnRoll.filter((student) => student.gender === "মেয়ে").length}</td><td>{studentsOnRoll.filter((student) => !["ছেলে", "মেয়ে"].includes(student.gender)).length}</td><td>{studentsOnRoll.length}</td></tr>
                </tbody></table></div>
              </section>
              <div className="dashboard-grid">
                <section className="panel">
                  <div className="panel-heading"><div><h3>দ্রুত কাজ</h3><p>প্রতিদিনের ব্যবস্থাপনায় যান</p></div></div>
                  <div className="quick-grid">
                    <QuickAction icon={UserRound} label="শিক্ষার্থী যোগ" onClick={() => { setStudentForm({}); setActiveTab("students"); }} />
                    <QuickAction icon={CalendarDays} label="উপস্থিতি নিন" onClick={() => setActiveTab("attendance")} />
                    <QuickAction icon={Award} label="পরীক্ষা তৈরি" onClick={() => { setExamForm(true); setActiveTab("exams"); }} />
                    <QuickAction icon={Bell} label="নোটিশ লিখুন" onClick={() => { setNoticeForm(true); setActiveTab("notices"); }} />
                  </div>
                </section>
                <section className="panel">
                  <div className="panel-heading"><div><h3>সাম্প্রতিক নোটিশ</h3><p>বিদ্যালয়ের ঘোষণাসমূহ</p></div><button className="text-button" onClick={() => setActiveTab("notices")}>সব দেখুন</button></div>
                  {data.notices.length ? <div className="notice-preview">{data.notices.slice(0, 3).map((item) => <div className="notice-row" key={item.id}><span className="notice-dot" /><div><strong>{item.title}</strong><small>{item.date}</small></div></div>)}</div> : <EmptyState message="এখনো কোনো নোটিশ যোগ করা হয়নি।" />}
                </section>
              </div>
              <section className="panel storage-panel"><ShieldCheck size={20} /><div><strong>{cloudEnabled ? "আপনার স্কুলের তথ্য ক্লাউডে" : "আপনার তথ্য আপনার ডিভাইসে"}</strong><p>{cloudEnabled ? "এই স্কুলের সদস্যরা অনলাইনে তথ্য ব্যবহার করেন। নিরাপদ স্থানে নিয়মিত ব্যাকআপ রাখুন।" : "ইন্টারনেট ছাড়াই ব্যবহার করুন। ব্রাউজার/ডিভাইস নষ্ট হলে তথ্য হারানো এড়াতে নিয়মিত ব্যাকআপ ডাউনলোড করে অন্য নিরাপদ স্থানে রাখুন।"}</p></div><button className="button secondary" onClick={exportBackup}><Download size={16} /> এখন ব্যাকআপ</button></section>
            </>
          )}

          {activeTab === "child-survey" && (
            <section className="panel">
              <div className="panel-heading">
                <div><h3>শিশু জরিপ</h3><p>বিদ্যালয়ের ক্যাচমেন্ট এলাকায় ০–১৪ বছরের শিশুদের শিক্ষা-সংক্রান্ত তথ্য আলাদাভাবে সংরক্ষণ করুন। এই জরিপের তথ্য শিক্ষার্থী তালিকা বা অন্য কোনো মডিউলের সঙ্গে যুক্ত নয়।</p></div>
                <button className="button primary" onClick={() => setChildSurveyForm(childSurveyForm ? null : {})}><Plus size={17} /> জরিপের তথ্য যোগ</button>
              </div>
              {childSurveyForm && <form className="form-card" key={childSurveyForm.id || "new-child-survey"} onSubmit={saveChildSurvey}>
                <div className="form-heading"><strong>{childSurveyForm.id ? "জরিপের তথ্য সম্পাদনা" : "নতুন শিশু জরিপ"}</strong><button type="button" className="icon-button" aria-label="ফরম বন্ধ" onClick={() => setChildSurveyForm(null)}><X size={17} /></button></div>
                <div className="form-grid">
                  <Field label="খানা নম্বর *"><input name="householdNumber" required defaultValue={childSurveyForm.householdNumber || ""} /></Field>
                  <Field label="গ্রামের নাম *"><input name="villageName" required defaultValue={childSurveyForm.villageName || ""} /></Field>
                  <Field label="ক্রমিক নম্বর *"><input name="serialNumber" required defaultValue={childSurveyForm.serialNumber || ""} /></Field>
                  <Field label="শিশুর নাম *"><input name="childName" required defaultValue={childSurveyForm.childName || ""} /></Field>
                  <Field label="শিশুর পিতার নাম"><input name="fatherName" defaultValue={childSurveyForm.fatherName || ""} /></Field>
                  <Field label="শিশুর মাতার নাম"><input name="motherName" defaultValue={childSurveyForm.motherName || ""} /></Field>
                  <Field label="বয়স (০–১৪ বছর) *"><input name="age" type="number" min="0" max="14" step="1" required defaultValue={childSurveyForm.age ?? ""} /></Field>
                  <Field label="লিঙ্গ *"><select name="genderCode" required defaultValue={childSurveyForm.genderCode || ""}><option value="">নির্বাচন করুন</option><option value="1">বালক — ১</option><option value="2">বালিকা — ২</option></select></Field>
                  <Field label="পঠিত শ্রেণি"><input name="grade" defaultValue={childSurveyForm.grade || ""} /></Field>
                  <Field label="পঠিত বিদ্যালয়ের নাম"><input name="schoolName" defaultValue={childSurveyForm.schoolName || ""} /></Field>
                  <Field label="বিশেষ চাহিদার ধরন"><input name="specialNeeds" defaultValue={childSurveyForm.specialNeeds || ""} /></Field>
                  <Field label="নিয়মিত স্কুলে যায়? *"><select name="attendsRegularly" required defaultValue={childSurveyForm.attendsRegularly || ""}><option value="">নির্বাচন করুন</option><option value="1">হ্যাঁ — ১</option><option value="2">না — ২</option></select></Field>
                  <Field label="খেলাধুলা/শেখার দিকে আগ্রহ আছে?"><select name="playLearningInterest" defaultValue={childSurveyForm.playLearningInterest || ""}><option value="">উত্তর নেই</option><option value="yes">হ্যাঁ</option><option value="no">না</option></select></Field>
                  <Field label="লেখাপড়া করে না?"><select name="doesNotStudy" defaultValue={childSurveyForm.doesNotStudy || ""}><option value="">উত্তর নেই</option><option value="yes">হ্যাঁ</option><option value="no">না</option></select></Field>
                  <Field label="মন্তব্য" className="wide-field"><textarea name="comments" rows="2" defaultValue={childSurveyForm.comments || ""} /></Field>
                </div>
                <div className="form-actions"><button type="button" className="button secondary" onClick={() => setChildSurveyForm(null)}>বাতিল</button><button className="button primary"><Save size={16} /> তথ্য সংরক্ষণ</button></div>
              </form>}
              <div className="panel-toolbar"><SearchBox value={search} onChange={setSearch} placeholder="নাম, খানা নম্বর বা গ্রামের নামে খুঁজুন" /><span className="helper-text">মোট {data.childSurveys.length}টি জরিপ</span></div>
              <div className="table-wrap child-survey-table"><table><thead><tr>
                <th>খানা নম্বর</th><th>গ্রামের নাম</th><th>ক্রমিক নং</th><th>শিশুর নাম</th><th>পিতার নাম</th><th>মাতার নাম</th><th>বয়স</th><th>লিঙ্গ</th><th>পঠিত শ্রেণি</th><th>বিদ্যালয়ের নাম</th><th>বিশেষ চাহিদার ধরন</th><th>নিয়মিত স্কুলে যায়</th><th>খেলাধুলা/শেখার দিকে আগ্রহ</th><th>লেখাপড়া করে না</th><th>মন্তব্য</th><th className="no-print">কাজ</th>
              </tr></thead><tbody>
                {data.childSurveys.filter((item) => !search.trim() || [item.householdNumber, item.villageName, item.childName, item.fatherName, item.motherName].some((value) => String(value || "").toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()))).map((item) => <tr key={item.id}>
                  <td>{item.householdNumber}</td><td>{item.villageName}</td><td>{item.serialNumber}</td><td><strong>{item.childName}</strong></td><td>{item.fatherName || "—"}</td><td>{item.motherName || "—"}</td><td>{item.age}</td><td>{item.genderCode === "1" ? "বালক — ১" : item.genderCode === "2" ? "বালিকা — ২" : "—"}</td><td>{item.grade || "—"}</td><td>{item.schoolName || "—"}</td><td>{item.specialNeeds || "—"}</td><td>{item.attendsRegularly === "1" ? "হ্যাঁ — ১" : item.attendsRegularly === "2" ? "না — ২" : "—"}</td><td>{item.playLearningInterest === "yes" ? "হ্যাঁ" : item.playLearningInterest === "no" ? "না" : "—"}</td><td>{item.doesNotStudy === "yes" ? "হ্যাঁ" : item.doesNotStudy === "no" ? "না" : "—"}</td><td>{item.comments || "—"}</td>
                  <td className="no-print"><div className="heading-actions"><button className="icon-button" aria-label={`${item.childName} জরিপ সম্পাদনা`} onClick={() => setChildSurveyForm(item)}><NotebookPen size={15} /></button><button className="icon-button danger" aria-label={`${item.childName} জরিপ মুছুন`} onClick={() => { if (window.confirm(`${item.childName}-এর জরিপের তথ্য মুছবেন?`)) update((previous) => ({ ...previous, childSurveys: (previous.childSurveys || []).filter((survey) => survey.id !== item.id) })); }}><Trash2 size={15} /></button></div></td>
                </tr>)}
              </tbody></table>
              {!data.childSurveys.length && <EmptyState message="এখনো শিশু জরিপের তথ্য যোগ করা হয়নি।" />}
              {data.childSurveys.length > 0 && !data.childSurveys.some((item) => !search.trim() || [item.householdNumber, item.villageName, item.childName, item.fatherName, item.motherName].some((value) => String(value || "").toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()))) && <EmptyState message="এই খোঁজে কোনো জরিপ পাওয়া যায়নি।" />}
              </div>
            </section>
          )}

          {activeTab === "students" && (
            <section className={`panel ${ledgerStudent ? "ledger-panel" : ""}`}>
              <div className="panel-heading">
                {ledgerStudent ? <>
                  <div><h3>{ledgerStudent.name} — শিক্ষার্থী লেজার</h3><p>শিক্ষার্থী পরিচিতি, শিক্ষাবর্ষভিত্তিক ফি, জমা ও বকেয়া</p></div>
                  <div className="heading-actions no-print"><Field label="শিক্ষাবর্ষ"><select value={ledgerYear} onChange={(event) => setLedgerYear(event.target.value)}>{academicYears.map((year) => <option key={year}>{year}</option>)}</select></Field><button className="button secondary" onClick={() => setLedgerStudentId("")}>তালিকায় ফিরুন</button><button className="button primary print-button" onClick={printPage}><Printer size={16} /> লেজার প্রিন্ট</button></div>
                </> : <>
                  <div><h3>শিক্ষার্থী তালিকা</h3><p>মোট {data.students.length} জন · সক্রিয় {studentsOnRoll.length} জন</p></div>
                  <div className="heading-actions"><SearchBox value={search} onChange={setSearch} placeholder="নাম, রোল বা অভিভাবক খুঁজুন" /><button className="button primary" onClick={() => setStudentForm({})}><Plus size={17} /> শিক্ষার্থী যোগ</button><button className="button secondary csv-button" onClick={exportStudentsCsv}><Download size={15} /> CSV</button><label className="button secondary file-button csv-button"><Upload size={15} /> CSV আমদানি<input type="file" accept=".csv,text/csv" onChange={importStudentsCsv} /></label><button className="button secondary print-button" onClick={printPage}><Printer size={16} /> প্রিন্ট</button></div>
                </>}
              </div>
              {ledgerStudent ? <div className="student-ledger">
                <div className="report-print-heading"><h2>{data.school.name || "বিদ্যালয়"} — শিক্ষার্থী লেজার</h2><p>{ledgerStudent.name} · শিক্ষাবর্ষ {ledgerYear} · শ্রেণি {ledgerGrade || "—"}</p></div>
                <section className="ledger-profile">
                  <h4>শিক্ষার্থীর তথ্য</h4>
                  <div className="ledger-details">
                    <div><span>নাম</span><strong>{ledgerStudent.name}</strong></div><div><span>রোল / আইডি</span><strong>{ledgerStudent.roll || "—"} / {ledgerStudent.studentId || "—"}</strong></div>
                    <div><span>শ্রেণি / শাখা</span><strong>{ledgerGrade || "—"}{ledgerStudent.section ? ` / ${ledgerStudent.section}` : ""}</strong></div><div><span>শিক্ষাবর্ষ</span><strong>{ledgerYear}</strong></div>
                    <div><span>পিতার নাম</span><strong>{ledgerStudent.fatherName || ledgerStudent.guardian || "—"}</strong></div><div><span>মাতার নাম</span><strong>{ledgerStudent.motherName || "—"}</strong></div>
                    <div><span>অভিভাবক / যোগাযোগ</span><strong>{ledgerStudent.guardian || "—"} · {ledgerStudent.phone || "—"}</strong></div>
                    <div><span>লিঙ্গ / অবস্থা</span><strong>{ledgerStudent.gender || "—"} / {ledgerStudent.status || "সক্রিয়"}</strong></div><div><span>জন্মতারিখ</span><strong>{ledgerStudent.birthDate || "—"}</strong></div><div><span>ভর্তির তারিখ</span><strong>{ledgerStudent.admissionDate || "—"}</strong></div>
                    <div><span>গ্রাম</span><strong>{ledgerStudent.village || "—"}</strong></div><div><span>ইউনিয়ন</span><strong>{ledgerStudent.union || "—"}</strong></div><div><span>উপজেলা</span><strong>{ledgerStudent.upazila || "—"}</strong></div><div><span>জেলা</span><strong>{ledgerStudent.district || "—"}</strong></div>
                    <div className="ledger-address"><span>অন্যান্য ঠিকানা</span><strong>{ledgerStudent.address || "—"}</strong></div>
                  </div>
                </section>
                <div className="fee-summary ledger-summary">
                  <StatCard icon={FileSpreadsheet} label="নির্ধারিত ফি" value={`৳ ${formatMoney(ledgerDue)}`} tone="blue" />
                  <StatCard icon={ReceiptText} label="মোট জমা" value={`৳ ${formatMoney(ledgerPaid)}`} tone="green" />
                  <StatCard icon={CalendarDays} label="মোট বকেয়া" value={`৳ ${formatMoney(Math.max(0, ledgerDue - ledgerPaid))}`} tone="amber" />
                </div>
                <h4 className="ledger-section-title">খাতভিত্তিক ফি ও বকেয়া</h4>
                <div className="table-wrap"><table><thead><tr><th>ফির খাত</th><th>ধরন</th><th>নির্ধারিত</th><th>জমা</th><th>বকেয়া</th></tr></thead><tbody>
                  {ledgerRows.map((row) => <tr key={row.category}><td><strong>{row.category}</strong></td><td>{row.frequency}</td><td>৳ {formatMoney(row.due)}</td><td>৳ {formatMoney(row.paid)}</td><td className="total-cell">৳ {formatMoney(row.remaining)}</td></tr>)}
                  {ledgerRows.length > 0 && <tr className="summary-total-row"><th>সর্বমোট</th><td></td><td>৳ {formatMoney(ledgerDue)}</td><td>৳ {formatMoney(ledgerPaid)}</td><td>৳ {formatMoney(Math.max(0, ledgerDue - ledgerPaid))}</td></tr>}
                </tbody></table>{!ledgerRows.length && <EmptyState message={`${ledgerYear} শিক্ষাবর্ষে এই শিক্ষার্থীর শ্রেণির জন্য ফির খাত সেটআপ বা জমা নেই।`} />}</div>
                <h4 className="ledger-section-title">লেনদেনের ইতিহাস</h4>
                <div className="table-wrap"><table><thead><tr><th>রসিদ</th><th>তারিখ</th><th>খাত</th><th>মাস</th><th>মন্তব্য</th><th>জমা</th></tr></thead><tbody>
                {ledgerPayments.map((fee) => <tr key={fee.id}><td className="roll-cell">{fee.receiptNo || "—"}</td><td>{fee.date || "—"}</td><td>{fee.category}</td><td>{fee.month || "—"}</td><td>{fee.note || "—"}</td><td className="total-cell">৳ {formatMoney(fee.amount)}</td></tr>)}
                </tbody></table>{!ledgerPayments.length && <EmptyState message={`${ledgerYear} শিক্ষাবর্ষে কোনো ফি জমা নেই।`} />}</div>
              </div> : <>
              <div className="csv-tools"><span>CSV-এর প্রথম সারিতে কলামের নাম দিন। আমদানিতে একই শ্রেণির একই রোল/আইডি থাকলে রেকর্ড হালনাগাদ হবে।</span><button className="text-button" onClick={downloadStudentCsvTemplate}>CSV টেমপ্লেট ডাউনলোড</button></div>
              {csvError && <div className="inline-error" role="alert">{csvError}<button className="icon-button danger" onClick={() => setCsvError("")}><X size={15} /></button></div>}
              {studentForm && <form className="form-card" onSubmit={saveStudent}>
                <div className="form-heading"><strong>{studentForm.id ? "শিক্ষার্থী তথ্য সম্পাদনা" : "নতুন শিক্ষার্থী"}</strong><button type="button" className="icon-button" onClick={() => setStudentForm(null)}><X size={17} /></button></div>
                <div className="form-grid">
                  <Field label="শিক্ষার্থীর নাম *"><input name="name" required defaultValue={studentForm.name || ""} /></Field>
                  <Field label="রোল *"><input name="roll" required defaultValue={studentForm.roll || ""} /></Field>
                  <Field label="শ্রেণি"><select name="grade" defaultValue={studentForm.grade || "১ম"}>{grades.map((grade) => <option key={grade}>{grade}</option>)}</select></Field>
                  <Field label="শাখা"><input name="section" placeholder="যেমন: ক" defaultValue={studentForm.section || ""} /></Field>
                  <Field label="শিক্ষার্থী আইডি"><input name="studentId" defaultValue={studentForm.studentId || ""} /></Field>
                  <Field label="লিঙ্গ"><select name="gender" defaultValue={studentForm.gender || ""}><option value="">নির্বাচন করুন</option><option>ছেলে</option><option>মেয়ে</option><option>অন্যান্য</option></select></Field>
                  <Field label="শিক্ষাবর্ষ"><input name="academicYear" defaultValue={studentForm.academicYear || data.school.academicYear} /></Field>
                  <Field label="জন্মতারিখ"><input type="date" name="birthDate" defaultValue={studentForm.birthDate || ""} /></Field>
                  <Field label="পিতার নাম"><input name="fatherName" defaultValue={studentForm.fatherName || ""} /></Field>
                  <Field label="মাতার নাম"><input name="motherName" defaultValue={studentForm.motherName || ""} /></Field>
                  <Field label="অভিভাবকের নাম"><input name="guardian" defaultValue={studentForm.guardian || ""} /></Field>
                  <Field label="অভিভাবকের ফোন"><input type="tel" name="phone" defaultValue={studentForm.phone || ""} /></Field>
                  <Field label="ভর্তির তারিখ"><input type="date" name="admissionDate" defaultValue={studentForm.admissionDate || today()} /></Field>
                  <Field label="অবস্থা"><select name="status" defaultValue={studentForm.status || "সক্রিয়"}><option>সক্রিয়</option><option>নিষ্ক্রিয়</option><option>স্নাতক</option></select></Field>
                  <Field label="গ্রাম"><input name="village" defaultValue={studentForm.village || ""} /></Field>
                  <Field label="ইউনিয়ন"><input name="union" defaultValue={studentForm.union || ""} /></Field>
                  <Field label="উপজেলা"><input name="upazila" defaultValue={studentForm.upazila || ""} /></Field>
                  <Field label="জেলা"><input name="district" defaultValue={studentForm.district || ""} /></Field>
                  <Field label="অন্যান্য ঠিকানা" className="wide-field"><input name="address" defaultValue={studentForm.address || ""} /></Field>
                </div>
                <div className="form-actions"><button type="button" className="button secondary" onClick={() => setStudentForm(null)}>বাতিল</button><button className="button primary"><Save size={16} /> সংরক্ষণ</button></div>
              </form>}
              <div className="table-wrap"><table><thead><tr><th>রোল</th><th>শিক্ষার্থী</th><th>শ্রেণি / শাখা</th><th>অভিভাবক</th><th>যোগাযোগ</th><th>অবস্থা</th><th className="no-print">কাজ</th></tr></thead><tbody>
                {filteredStudents.map((student) => <tr key={student.id}><td className="roll-cell">{student.roll}</td><td><button className="student-name-link" onClick={() => { setLedgerStudentId(student.id); setLedgerYear(String(student.academicYear || data.school.academicYear)); }}><strong>{student.name}</strong></button><small>{student.studentId || "আইডি নেই"}</small></td><td>{student.grade || "—"}{student.section ? ` / ${student.section}` : ""}</td><td>{student.guardian || "—"}</td><td>{student.phone || "—"}</td><td><span className={`pill ${student.status === "নিষ்க্রিয়" ? "muted-pill" : "success-pill"}`}>{student.status || "সক্রিয়"}</span></td><td className="row-actions no-print"><button className="text-button" onClick={() => editStudent(student)}>সম্পাদনা</button><button className="icon-button danger" aria-label="মুছুন" onClick={() => removeStudent(student)}><Trash2 size={16} /></button></td></tr>)}
              </tbody></table>{!filteredStudents.length && <EmptyState message={search ? "এই অনুসন্ধানে কোনো শিক্ষার্থী পাওয়া যায়নি।" : "এখনো কোনো শিক্ষার্থী যোগ করা হয়নি।"} />}</div>
              </>}
            </section>
          )}

          {activeTab === "staff" && (
            <section className="panel">
              <div className="panel-heading"><div><h3>শিক্ষক ও কর্মচারী</h3><p>মোট {data.staff.length} জন</p></div><div className="heading-actions"><SearchBox value={search} onChange={setSearch} placeholder="নাম বা পদবি খুঁজুন" /><button className="button primary" onClick={() => setStaffForm({})}><Plus size={17} /> কর্মী যোগ</button><button className="button secondary print-button" onClick={printPage}><Printer size={16} /> প্রিন্ট</button></div></div>
              {staffForm && <form className="form-card" onSubmit={saveStaff}><div className="form-heading"><strong>{staffForm.id ? "কর্মীর তথ্য সম্পাদনা" : "নতুন শিক্ষক/কর্মচারী"}</strong><button type="button" className="icon-button" onClick={() => setStaffForm(null)}><X size={17} /></button></div>
                <div className="form-grid"><Field label="নাম *"><input name="name" required defaultValue={staffForm.name || ""} /></Field><Field label="পদবি"><input name="role" placeholder="যেমন: সহকারী শিক্ষক" defaultValue={staffForm.role || ""} /></Field><Field label="মোবাইল"><input name="phone" type="tel" defaultValue={staffForm.phone || ""} /></Field><Field label="শিক্ষাগত যোগ্যতা"><input name="qualification" defaultValue={staffForm.qualification || ""} /></Field><Field label="যোগদানের তারিখ"><input name="joinDate" type="date" defaultValue={staffForm.joinDate || ""} /></Field><Field label="স্টাফ আইডি"><input name="staffId" defaultValue={staffForm.staffId || ""} /></Field></div>
                <div className="form-actions"><button type="button" className="button secondary" onClick={() => setStaffForm(null)}>বাতিল</button><button className="button primary"><Save size={16} /> সংরক্ষণ</button></div></form>}
              <div className="table-wrap"><table><thead><tr><th>নাম</th><th>পদবি</th><th>স্টাফ আইডি</th><th>যোগ্যতা</th><th>মোবাইল</th><th>যোগদানের তারিখ</th><th className="no-print">কাজ</th></tr></thead><tbody>
                {data.staff.filter((person) => !search || [person.name, person.role, person.staffId].some((value) => String(value || "").toLocaleLowerCase().includes(search.toLocaleLowerCase()))).map((person) => <tr key={person.id}><td><strong>{person.name}</strong></td><td>{person.role || "—"}</td><td>{person.staffId || "—"}</td><td>{person.qualification || "—"}</td><td>{person.phone || "—"}</td><td>{person.joinDate || "—"}</td><td className="row-actions no-print"><button className="text-button" onClick={() => setStaffForm(person)}>সম্পাদনা</button><button className="icon-button danger" aria-label="মুছুন" onClick={() => { if (window.confirm(`${person.name} এর তথ্য মুছবেন?`)) update((previous) => ({ ...previous, staff: previous.staff.filter((item) => item.id !== person.id) })); }}><Trash2 size={16} /></button></td></tr>)}
              </tbody></table>{!data.staff.length && <EmptyState message="এখনো কোনো শিক্ষক বা কর্মচারীর তথ্য যোগ করা হয়নি।" />}</div>
            </section>
          )}

          {activeTab === "accounts" && canManageAccounts && (
            <section className="panel">
              <div className="panel-heading"><div><h3>শিক্ষক লগইন অ্যাকাউন্ট</h3><p>অ্যাডমিন হিসেবে লগইন করে শিক্ষকদের স্থানীয় অ্যাকাউন্ট পরিচালনা করুন</p></div><button className="button primary" onClick={() => setAccountForm(!accountForm)}><Plus size={17} /> শিক্ষক অ্যাকাউন্ট</button></div>
              <div className="security-note"><LockKeyhole size={17} /><span>{cloudEnabled ? "পাসওয়ার্ড Firebase Authentication যাচাই করে; Firestore-এ শুধু স্কুল-সদস্যতার নাম ও ভূমিকা থাকে। অ্যাকাউন্ট সরালে এই স্কুলে প্রবেশাধিকার বাতিল হবে।" : "পাসওয়ার্ড ডিভাইসে salted PBKDF2 হ্যাশ হিসেবে থাকে। এটি স্থানীয় অ্যাপ-লক—সার্ভার-ভিত্তিক পরিচয় যাচাই নয়; ডিভাইসের OS অ্যাকাউন্টও সুরক্ষিত রাখুন।"}</span></div>
              {accountForm && <form className="form-card" onSubmit={createTeacherAccount}><div className="form-heading"><strong>শিক্ষকের লগইন তৈরি</strong><button type="button" className="icon-button" onClick={() => setAccountForm(false)}><X size={17} /></button></div>
                <div className="form-grid"><Field label="শিক্ষকের নাম *"><input name="name" required /></Field><Field label="ইউজারনেম *"><input name="username" required minLength="3" maxLength="32" pattern="(?:[a-zA-Z0-9._]|-)+" autoComplete="username" /></Field><Field label="পাসওয়ার্ড (কমপক্ষে ৮ অক্ষর) *"><input name="password" required minLength="8" type="password" autoComplete="new-password" /></Field></div>
                <div className="form-actions"><button type="button" className="button secondary" onClick={() => setAccountForm(false)}>বাতিল</button><button className="button primary"><LockKeyhole size={16} /> অ্যাকাউন্ট তৈরি</button></div>
              </form>}
              <div className="table-wrap"><table><thead><tr><th>নাম</th><th>ইউজারনেম</th><th>ভূমিকা</th><th>লগইন</th><th className="no-print">কাজ</th></tr></thead><tbody>
                {data.users.map((user) => {
                  const userId = user.uid || user.id;
                  return <tr key={userId}><td><strong>{user.name}</strong></td><td>{user.username}</td><td><span className={`pill ${user.role === "admin" ? "success-pill" : ""}`}>{user.role === "admin" ? "অ্যাডমিন" : "শিক্ষক"}</span></td><td>{cloudEnabled ? "Firebase Auth" : "নিরাপদ হ্যাশ"}</td><td className="row-actions no-print">{userId !== (sessionUser.uid || sessionUser.id) && cloudEnabled && user.role === "teacher" && <button className="icon-button" aria-label={`${user.name}-এর পাসওয়ার্ড বদলান`} title="পাসওয়ার্ড বদলান" onClick={() => resetTeacherPassword(user)}><LockKeyhole size={16} /></button>}{userId !== (sessionUser.uid || sessionUser.id) && <button className="icon-button danger" aria-label={`${user.name} এর লগইন প্রবেশাধিকার বাতিল করুন`} title={cloudEnabled ? "স্কুলে প্রবেশাধিকার বাতিল করুন" : "অ্যাকাউন্ট মুছুন"} onClick={() => removeTeacherAccount(user)}><Trash2 size={16} /></button>}</td></tr>;
                })}
              </tbody></table></div>
            </section>
          )}

          {activeTab === "fees" && (
            <section className="panel">
                      <div className="panel-heading"><div><h3>শিক্ষাবর্ষভিত্তিক ফি সেটআপ ও আদায়</h3><p>শ্রেণি অনুযায়ী ফি নির্ধারণ করুন, জমা নিন এবং শিক্ষার্থীর লেজার দেখুন</p></div><div className="heading-actions"><Field label="শিক্ষাবর্ষ"><select value={feeYear} onChange={(event) => { setFeeYear(event.target.value); setFeeCategory(""); }}><option value={data.school.academicYear}>{data.school.academicYear}</option>{academicYears.filter((year) => year !== data.school.academicYear).map((year) => <option key={year}>{year}</option>)}</select></Field><button className="button secondary" onClick={() => setFeeSetupForm(!feeSetupForm)}><Settings2 size={16} /> ফি খাত সেটআপ</button><button className="button secondary" onClick={exportFeesCsv}><Download size={15} /> CSV</button><button className="button secondary print-button" onClick={printPage}><Printer size={16} /> প্রিন্ট</button><button className="button primary" onClick={() => setFeeForm(!feeForm)}><Plus size={17} /> ফি জমা</button></div></div>
              <div className="fee-summary">
                        <StatCard icon={ReceiptText} label="এই শিক্ষাবর্ষে জমা" value={`৳ ${formatMoney(feesForYear.reduce((sum, fee) => sum + Number(fee.amount || 0), 0))}`} tone="green" />
                        <StatCard icon={CalendarDays} label="আজকের জমা" value={`৳ ${formatMoney(feesForYear.filter((fee) => fee.date === today()).reduce((sum, fee) => sum + Number(fee.amount || 0), 0))}`} tone="amber" />
                        <StatCard icon={FileSpreadsheet} label="এই বছরের রসিদ" value={feesForYear.length} tone="blue" />
              </div>
                      {feeSetupForm && <form className="form-card" onSubmit={saveFeeStructure}><div className="form-heading"><strong>শ্রেণি ও শিক্ষাবর্ষের ফি খাত সেটআপ</strong><button type="button" className="icon-button" onClick={() => setFeeSetupForm(false)}><X size={17} /></button></div>
                        <div className="form-grid"><Field label="শিক্ষাবর্ষ *"><input name="academicYear" type="number" min="2000" max="9999" required defaultValue={feeYear} /></Field><Field label="শ্রেণি *"><select name="grade" required defaultValue={selectedGrade}>{grades.map((grade) => <option key={grade}>{grade}</option>)}</select></Field><Field label="ফির খাত *"><select name="category" required defaultValue=""><option value="" disabled>ফির খাত নির্বাচন</option>{feeCategories.map((category) => <option key={category}>{category}</option>)}</select></Field><Field label="ফির ধরন *"><select name="frequency" value={feeSetupFrequency} onChange={(event) => setFeeSetupFrequency(event.target.value)}><option>বার্ষিক</option><option>মাসিক</option></select></Field><Field label={feeSetupFrequency === "মাসিক" ? "প্রতি মাসের ফি *" : "বার্ষিক ফি *"}><input name="amount" type="number" min="0.01" step="0.01" required /></Field>{feeSetupFrequency === "মাসিক" && <Field label="বছরে কিস্তির সংখ্যা *"><input name="installments" type="number" min="1" max="12" step="1" defaultValue="12" required /></Field>}</div>
                        <div className="form-actions"><button type="button" className="button secondary" onClick={() => setFeeSetupForm(false)}>বাতিল</button><button className="button primary"><Save size={16} /> ফি সেটআপ সংরক্ষণ</button></div>
              </form>}
                      <div className="ledger-setup">
                        <h4>{feeYear} শিক্ষাবর্ষের ফি খাত</h4>
                        <div className="table-wrap"><table><thead><tr><th>শ্রেণি</th><th>ফির খাত</th><th>ধরন</th><th>পরিমাণ</th><th className="no-print">কাজ</th></tr></thead><tbody>
                          {data.feeStructures.filter((structure) => structure.academicYear === feeYear).map((structure) => <tr key={structure.id}><td>{structure.grade}</td><td><strong>{structure.category}</strong></td><td>{structure.frequency === "মাসিক" ? `মাসিক · ${structure.installments || 12} কিস্তি` : "বার্ষিক"}</td><td>৳ {formatMoney(Number(structure.amount || 0) * (structure.frequency === "মাসিক" ? Number(structure.installments || 12) : 1))}{structure.frequency === "মাসিক" && <small>প্রতি কিস্তি ৳ {formatMoney(structure.amount)}</small>}</td><td className="no-print"><button className="icon-button danger" aria-label="ফি সেটআপ মুছুন" onClick={() => { if (window.confirm(`${structure.grade} শ্রেণির ${structure.category} সেটআপ মুছবেন? আগের জমার রেকর্ড অক্ষত থাকবে।`)) update((previous) => ({ ...previous, feeStructures: previous.feeStructures.filter((item) => item.id !== structure.id) })); }}><Trash2 size={16} /></button></td></tr>)}
                        </tbody></table>{!data.feeStructures.some((structure) => structure.academicYear === feeYear) && <EmptyState message={`${feeYear} শিক্ষাবর্ষের ফি খাত এখনো সেটআপ করা হয়নি।`} />}</div>
                      </div>
                      {feeForm && <form className="form-card" onSubmit={saveFee}><div className="form-heading"><strong>ফি গ্রহণ ও রসিদ তৈরি</strong><button type="button" className="icon-button" onClick={() => setFeeForm(false)}><X size={17} /></button></div>
                        <input type="hidden" name="academicYear" value={feeYear} />
                        <div className="form-grid"><Field label="শিক্ষার্থী *"><select name="studentId" required value={feeStudentId} onChange={(event) => { setFeeStudentId(event.target.value); setFeeCategory(""); }}><option value="">শিক্ষার্থী নির্বাচন</option>{studentsOnRoll.map((student) => <option key={student.id} value={student.id}>{student.name} · {student.grade} · রোল {student.roll}</option>)}</select></Field><Field label="শিক্ষাবর্ষ"><input value={feeYear} readOnly /></Field><Field label="ফির খাত *"><select name="category" required value={feeCategory} onChange={(event) => setFeeCategory(event.target.value)}><option value="">সেটআপ করা খাত নির্বাচন</option>{paymentCategories.map((category) => <option key={category}>{category}</option>)}</select></Field><Field label="টাকার পরিমাণ *"><input name="amount" type="number" min="0.01" step="0.01" required /></Field><Field label="তারিখ"><input name="date" type="date" defaultValue={today()} /></Field>{selectedPaymentStructure?.frequency === "মাসিক" && <Field label="কিস্তির মাস *"><select name="month" required defaultValue=""><option value="" disabled>মাস নির্বাচন</option>{bengaliMonths.map((month) => <option key={month}>{month} {feeYear}</option>)}</select></Field>}<Field label="মন্তব্য"><input name="note" /></Field></div>
                        {!paymentCategories.length && <p className="helper-text">এই শিক্ষাবর্ষে শিক্ষার্থীর শ্রেণির জন্য আগে ফি খাত সেটআপ করুন।</p>}
                        <div className="form-actions"><button type="button" className="button secondary" onClick={() => setFeeForm(false)}>বাতিল</button><button className="button primary"><ReceiptText size={16} /> জমা ও রসিদ</button></div>
                      </form>}
                      <div className="table-wrap"><table><thead><tr><th>রসিদ</th><th>তারিখ</th><th>শিক্ষার্থী</th><th>শ্রেণি / রোল</th><th>বিবরণ / মাস</th><th>টাকা</th><th className="no-print">কাজ</th></tr></thead><tbody>{feesForYear.map((fee) => {
                        const student = data.students.find((item) => item.id === fee.studentId);
                        return <tr key={fee.id}><td className="roll-cell">{fee.receiptNo}</td><td>{fee.date}</td><td>{student ? <button className="student-name-link" onClick={() => { setLedgerStudentId(student.id); setLedgerYear(feeAcademicYear(fee)); setActiveTab("students"); }}>{student.name}</button> : "মুছে ফেলা শিক্ষার্থী"}</td><td>{student ? `${student.grade} / ${student.roll}` : "—"}</td><td>{fee.category}<small>{fee.month || fee.note || ""}</small></td><td className="total-cell">৳ {formatMoney(fee.amount)}</td><td className="no-print"><button className="icon-button danger" aria-label="রসিদ মুছুন" onClick={() => { if (window.confirm(`${fee.receiptNo} রসিদটি মুছবেন?`)) update((previous) => ({ ...previous, fees: previous.fees.filter((item) => item.id !== fee.id) })); }}><Trash2 size={16} /></button></td></tr>;
                      })}</tbody></table>{!feesForYear.length && <EmptyState message={`${feeYear} শিক্ষাবর্ষে কোনো ফি জমা হয়নি।`} />}</div>
                      <p className="helper-text">মাসিক খাতের বার্ষিক বকেয়া সেটআপ করা কিস্তির সংখ্যা অনুযায়ী গণনা হবে। শিক্ষার্থীর নাম চাপলে তার বিস্তারিত লেজার খুলবে।</p>
                    </section>
                  )}

          {activeTab === "attendance" && (
            <section className="panel">
              <div className="panel-heading"><div><h3>দৈনিক উপস্থিতি</h3><p>তারিখ ও শ্রেণি অনুযায়ী উপস্থিতি নিন</p></div><button className="button secondary print-button" onClick={printPage}><Printer size={16} /> প্রিন্ট</button></div>
              <div className="filter-bar"><Field label="তারিখ"><input type="date" value={selectedDate} onChange={(event) => setSelectedDate(event.target.value)} /></Field><Field label="শ্রেণি"><select value={selectedGrade} onChange={(event) => setSelectedGrade(event.target.value)}>{grades.map((grade) => <option key={grade}>{grade}</option>)}</select></Field>
                <div className="attendance-summary"><span><i className="present-dot" /> উপস্থিত <b>{attendanceForGrade.filter((student) => currentAttendance[student.id] === "উপস্থিত").length}</b></span><span><i className="absent-dot" /> অনুপস্থিত <b>{attendanceForGrade.filter((student) => currentAttendance[student.id] === "অনুপস্থিত").length}</b></span><span>মোট <b>{attendanceForGrade.length}</b></span></div>
              </div>
              <div className="table-wrap"><table><thead><tr><th>রোল</th><th>শিক্ষার্থী</th><th>শাখা</th><th>উপস্থিতির অবস্থা</th></tr></thead><tbody>{attendanceForGrade.map((student) => <tr key={student.id}><td className="roll-cell">{student.roll}</td><td><strong>{student.name}</strong><small>{student.studentId || ""}</small></td><td>{student.section || "—"}</td><td className="attendance-buttons">{["উপস্থিত", "অনুপস্থিত", "ছুটি"].map((status) => <button key={status} className={`attendance-choice ${currentAttendance[student.id] === status ? `selected ${status === "উপস্থিত" ? "is-present" : status === "অনুপস্থিত" ? "is-absent" : "is-leave"}` : ""}`} onClick={() => saveAttendance(student.id, status)}>{status}</button>)}</td></tr>)}</tbody></table>{!attendanceForGrade.length && <EmptyState message={`${selectedGrade} শ্রেণিতে কোনো সক্রিয় শিক্ষার্থী নেই। আগে শিক্ষার্থী যোগ করুন।`} />}</div>
              <p className="helper-text">উপস্থিতি নির্বাচন করলেই স্বয়ংক্রিয়ভাবে {cloudEnabled ? "স্কুলের ক্লাউডে" : "এই ডিভাইসে"} সংরক্ষিত হয়।</p>
            </section>
          )}

          {activeTab === "attendance-report" && (
            <section className="panel">
              <div className="panel-heading"><div><h3>উপস্থিতি প্রতিবেদন</h3><p>তারিখের পরিসর অনুযায়ী উপস্থিতি, অনুপস্থিতি ও উপস্থিতির হার</p></div><div className="heading-actions"><button className="button secondary" onClick={exportAttendanceCsv}><Download size={15} /> CSV</button><button className="button primary print-button" onClick={printPage}><Printer size={16} /> PDF / প্রিন্ট</button></div></div>
              <div className="filter-bar report-filters"><Field label="শুরুর তারিখ"><input type="date" value={reportStart} onChange={(event) => setReportStart(event.target.value)} /></Field><Field label="শেষ তারিখ"><input type="date" value={reportEnd} onChange={(event) => setReportEnd(event.target.value)} /></Field><Field label="শ্রেণি"><select value={reportGrade} onChange={(event) => setReportGrade(event.target.value)}><option>সব শ্রেণি</option>{grades.map((grade) => <option key={grade}>{grade}</option>)}</select></Field></div>
              {reportStart > reportEnd ? <div className="inline-error">শুরুর তারিখ শেষ তারিখের পরে হতে পারবে না।</div> : <>
                <div className="report-print-heading"><h2>{data.school.name || "বিদ্যালয়"} — উপস্থিতি প্রতিবেদন</h2><p>সময়কাল: {reportStart} থেকে {reportEnd} · {reportGrade}</p></div>
                <div className="table-wrap"><table><thead><tr><th>রোল</th><th>শিক্ষার্থী</th><th>শ্রেণি</th><th>উপস্থিত</th><th>অনুপস্থিত</th><th>ছুটি</th><th>রেকর্ডকৃত দিন</th><th>উপস্থিতির হার</th></tr></thead><tbody>{getAttendanceReport().map(({ student, উপস্থিত, অনুপস্থিত, ছুটি, recorded, rate }) => <tr key={student.id}><td className="roll-cell">{student.roll}</td><td><strong>{student.name}</strong></td><td>{student.grade}</td><td>{উপস্থিত}</td><td>{অনুপস্থিত}</td><td>{ছুটি}</td><td>{recorded}</td><td className="total-cell">{rate}%</td></tr>)}</tbody></table>{!getAttendanceReport().length && <EmptyState message="এই সময়কালের জন্য কোনো উপস্থিতি রেকর্ড পাওয়া যায়নি।" />}</div>
                <p className="helper-text">PDF পেতে “PDF / প্রিন্ট” চাপুন এবং প্রিন্ট ডায়ালগে “Save as PDF” নির্বাচন করুন। শুধু যেসব দিনে উপস্থিতি নেয়া হয়েছে সেগুলোই গণনায় আসে।</p>
              </>}
            </section>
          )}

          {activeTab === "homework" && (
            <section className="panel">
              <div className="panel-heading"><div><h3>বাড়ির কাজের রেকর্ড</h3><p>শ্রেণিভিত্তিক কাজ দিন এবং প্রত্যেক শিক্ষার্থীর জমার অবস্থা দেখুন</p></div><div className="heading-actions"><Field label="শ্রেণি"><select value={homeworkGrade} onChange={(event) => setHomeworkGrade(event.target.value)}>{grades.map((grade) => <option key={grade}>{grade}</option>)}</select></Field><button className="button primary" onClick={() => setHomeworkForm(!homeworkForm)}><Plus size={17} /> বাড়ির কাজ দিন</button></div></div>
              {homeworkForm && <form className="form-card" onSubmit={saveHomework}>
                <div className="form-heading"><strong>নতুন বাড়ির কাজ</strong><button type="button" className="icon-button" onClick={() => setHomeworkForm(false)}><X size={17} /></button></div>
                <div className="form-grid">
                  <Field label="শ্রেণি"><select name="grade" value={homeworkGrade} onChange={(event) => setHomeworkGrade(event.target.value)}>{grades.map((grade) => <option key={grade}>{grade}</option>)}</select></Field>
                  <Field label="বিষয় *"><select name="subject" required defaultValue=""><option value="" disabled>বিষয় নির্বাচন</option>{(data.gradeSubjects[homeworkGrade] || []).map((subject) => <option key={subject.id}>{subject.name}</option>)}</select></Field>
                  <Field label="শিরোনাম *"><input name="title" required placeholder="যেমন: ৩য় অধ্যায়ের অনুশীলনী" /></Field>
                  <Field label="দেওয়ার তারিখ"><input name="assignedDate" type="date" defaultValue={today()} /></Field>
                  <Field label="জমার শেষ তারিখ"><input name="dueDate" type="date" /></Field>
                  <Field label="শিক্ষক"><input name="teacher" defaultValue={sessionUser.name} /></Field>
                  <Field label="নির্দেশনা / বিস্তারিত" className="wide-field"><textarea name="description" rows="3" /></Field>
                </div>
                <div className="form-actions"><button type="button" className="button secondary" onClick={() => setHomeworkForm(false)}>বাতিল</button><button className="button primary"><Save size={16} /> রেকর্ড সংরক্ষণ</button></div>
              </form>}
              <div className="homework-list">{data.homework.filter((item) => item.grade === homeworkGrade).map((item) => {
                const roster = Object.entries(item.students || {});
                const submitted = roster.filter(([, record]) => record.status === "জমা").length;
                const late = roster.filter(([, record]) => record.status === "দেরিতে জমা").length;
                return <article className="homework-card" key={item.id}>
                  <div className="homework-card-heading"><div><span className="pill">{item.subject}</span><h4>{item.title}</h4><p>{item.description || "কোনো অতিরিক্ত নির্দেশনা নেই।"}</p><small>দেওয়া: {item.assignedDate} · জমার শেষ তারিখ: {item.dueDate || "নির্ধারিত নয়"} · শিক্ষক: {item.teacher}</small></div><div className="homework-counts"><span className="success-pill">{submitted} জমা</span><span className="muted-pill">{late} দেরিতে</span><span>{roster.length - submitted - late} বাকি</span></div></div>
                  <div className="table-wrap"><table><thead><tr><th>রোল</th><th>শিক্ষার্থী</th><th>অবস্থা</th><th className="no-print">জমার অবস্থা হালনাগাদ</th></tr></thead><tbody>{roster.map(([studentId, record]) => <tr key={studentId}><td className="roll-cell">{record.roll || "—"}</td><td><strong>{record.name || data.students.find((student) => student.id === studentId)?.name || "শিক্ষার্থী"}</strong></td><td><span className={`pill ${record.status === "জমা" ? "success-pill" : record.status === "দেরিতে জমা" ? "late-pill" : "muted-pill"}`}>{record.status}</span></td><td className="homework-status-buttons no-print">{["বাকি", "জমা", "দেরিতে জমা"].map((status) => <button key={status} className={`attendance-choice ${record.status === status ? `selected ${status === "জমা" ? "is-present" : status === "দেরিতে জমা" ? "is-leave" : ""}` : ""}`} onClick={() => updateHomeworkStatus(item.id, studentId, status)}>{status}</button>)}</td></tr>)}</tbody></table></div>
                </article>;
              })}{!data.homework.some((item) => item.grade === homeworkGrade) && <EmptyState message={`${homeworkGrade} শ্রেণির জন্য এখনো বাড়ির কাজের রেকর্ড নেই।`} />}</div>
            </section>
          )}

          {activeTab === "promotions" && (
            <section className="panel">
              <div className="panel-heading"><div><h3>শিক্ষাবর্ষ পরিবর্তন ও প্রমোশন</h3><p>এক ধাপে সব শ্রেণির সক্রিয় শিক্ষার্থীকে পরের শ্রেণিতে স্থানান্তর করুন</p></div></div>
              <div className="promotion-warning"><ArrowRightLeft size={19} /><span>এই কাজটি নির্বাচিত উৎস শিক্ষাবর্ষের সব সক্রিয় শিক্ষার্থীর শ্রেণি এক ধাপ এগিয়ে দেয়। ৫ম শ্রেণির শিক্ষার্থী “স্নাতক” হিসেবে চিহ্নিত হবে। একই শিক্ষাবর্ষের প্রমোশন দ্বিতীয়বার চালানো যাবে না। আগে অবশ্যই ব্যাকআপ রাখুন।</span></div>
              <form className="promotion-form" onSubmit={promoteStudents}>
                <div className="form-grid">
                  <Field label="যে শিক্ষাবর্ষ থেকে"><input name="fromYear" type="number" min="2000" max="9999" value={promotionFromYear} onChange={(event) => setPromotionFromYear(event.target.value)} required /></Field>
                  <Field label="যে শিক্ষাবর্ষে"><input name="toYear" type="number" min="2001" max="9999" value={promotionToYear} onChange={(event) => setPromotionToYear(event.target.value)} required /></Field>
                  <Field label="প্রমোশন হবে"><input value="সব শ্রেণিতে পরবর্তী শ্রেণি" readOnly /></Field>
                </div>
                <div className="table-wrap promotion-preview"><table><thead><tr><th>বর্তমান শ্রেণি</th><th>পরবর্তী শিক্ষাবর্ষে</th><th>ছেলে</th><th>মেয়ে</th><th>অন্যান্য / উল্লেখ নেই</th><th>মোট</th></tr></thead><tbody>{grades.map((grade) => {
                  const cohort = promotionCohort.filter((student) => student.grade === grade);
                  const boys = cohort.filter((student) => student.gender === "ছেলে").length;
                  const girls = cohort.filter((student) => student.gender === "মেয়ে").length;
                  return <tr key={grade}><td><strong>{grade}</strong></td><td>{nextGrade(grade) || "স্নাতক"}</td><td>{boys}</td><td>{girls}</td><td>{cohort.length - boys - girls}</td><td className="total-cell">{cohort.length}</td></tr>;
                })}</tbody><tfoot><tr><th>মোট</th><td>—</td><td>{promotionCohort.filter((student) => student.gender === "ছেলে").length}</td><td>{promotionCohort.filter((student) => student.gender === "মেয়ে").length}</td><td>{promotionCohort.filter((student) => !["ছেলে", "মেয়ে"].includes(student.gender)).length}</td><td>{promotionCohort.length}</td></tr></tfoot></table></div>
                <div className="form-actions"><span className="helper-text">{promotionCohort.length} জন শিক্ষার্থী প্রমোশনের জন্য পাওয়া গেছে।</span><button className="button primary" disabled={!promotionCohort.length}><ArrowRightLeft size={16} /> প্রমোশন সম্পন্ন</button></div>
              </form>
              <div className="promotion-history"><h4>প্রমোশন ইতিহাস</h4>{data.promotions.length ? <div className="table-wrap"><table><thead><tr><th>তারিখ</th><th>শিক্ষাবর্ষ</th><th>শ্রেণি পরিবর্তন</th><th>শিক্ষার্থী</th></tr></thead><tbody>{data.promotions.map((promotion) => <tr key={promotion.id}><td>{promotion.date}</td><td>{promotion.fromYear} → {promotion.toYear}</td><td>{promotion.fromGrade} → {promotion.toGrade}</td><td>{promotion.studentIds?.length || 0} জন</td></tr>)}</tbody></table></div> : <EmptyState message="এখনো কোনো প্রমোশন রেকর্ড নেই।" />}</div>
            </section>
          )}

          {activeTab === "subjects" && (
            <section className="panel">
              <div className="panel-heading"><div><h3>শ্রেণিভিত্তিক বিষয় সেটআপ</h3><p>প্রতিটি শ্রেণির পাঠ্যবিষয় যোগ, নাম পরিবর্তন বা তালিকা থেকে সরান</p></div></div>
              <div className="filter-bar subject-toolbar"><Field label="শ্রেণি নির্বাচন"><select value={subjectDraftGrade} onChange={(event) => setSubjectDraftGrade(event.target.value)}>{grades.map((grade) => <option key={grade}>{grade}</option>)}</select></Field><span>বিষয় তালিকা পরে পরীক্ষা সেটআপে ব্যবহার হবে। এখানে পরিবর্তন করলে আগে তৈরি পরীক্ষার নম্বর কাঠামো বদলাবে না।</span></div>
              <form className="add-subject-form" onSubmit={addGradeSubject}><Field label={`${subjectDraftGrade} শ্রেণির নতুন বিষয়`}><input name="subjectName" required placeholder="বিষয়ের নাম লিখুন" /></Field><button className="button primary"><Plus size={16} /> বিষয় যোগ</button></form>
              <div className="subject-list-editor">
                {(data.gradeSubjects[subjectDraftGrade] || []).map((subject, index) => (
                  <div className="subject-editor-row" key={subject.id}>
                    <span className="subject-index">{index + 1}</span>
                    <label className="field"><span>বিষয়ের নাম</span><input key={`${subject.id}-${subject.name}`} defaultValue={subject.name} onBlur={(event) => renameGradeSubject(subjectDraftGrade, subject.id, event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }} /></label>
                    <button className="icon-button danger" aria-label={`${subject.name} বিষয় সরান`} onClick={() => removeGradeSubject(subjectDraftGrade, subject)}><Trash2 size={16} /></button>
                  </div>
                ))}
                {!(data.gradeSubjects[subjectDraftGrade] || []).length && <EmptyState message={`${subjectDraftGrade} শ্রেণিতে বিষয় যোগ করা হয়নি। পরীক্ষা সেটআপের আগে বিষয় যোগ করুন।`} />}
              </div>
            </section>
          )}

          {activeTab === "exams" && (
            <section className="panel">
              <div className="panel-heading"><div><h3>পরীক্ষা ও ফলাফল</h3><p>পরীক্ষা তৈরি করুন, বিষয়ভিত্তিক নম্বর বিভাজন ঠিক করুন এবং ফলাফল লিখুন</p></div><div className="heading-actions"><button className="button secondary print-button" onClick={printPage}><Printer size={16} /> ফলাফল প্রিন্ট</button><button className="button primary" onClick={() => { setExamDraftGrade(selectedGrade); setExamDraftBreakdown(makeDefaultBreakdown(data.gradeSubjects[selectedGrade] || [])); setExamForm(!examForm); }}><Plus size={17} /> পরীক্ষা সেটআপ</button></div></div>
              {examForm && <form className="form-card exam-setup-form" onSubmit={saveExam}>
                <div className="form-heading"><strong>পরীক্ষা ও নম্বর বিভাজন সেটআপ</strong><button type="button" className="icon-button" onClick={() => setExamForm(false)}><X size={17} /></button></div>
                <div className="form-grid">
                  <Field label="পরীক্ষার ধরন"><select name="type" value={examDraftType} onChange={(event) => setExamDraftType(event.target.value)}>{examTypes.map((type) => <option key={type}>{type}</option>)}</select></Field>
                  {examDraftType === "মাসিক পরীক্ষা" && <Field label="পরীক্ষার মাস *"><input type="month" name="month" required /></Field>}
                  <Field label="শিক্ষাবর্ষ"><input name="year" defaultValue={data.school.academicYear || new Date().getFullYear()} /></Field>
                  <Field label="শ্রেণি"><select name="grade" value={examDraftGrade} onChange={(event) => { const grade = event.target.value; setExamDraftGrade(grade); setExamDraftBreakdown(makeDefaultBreakdown(data.gradeSubjects[grade] || [])); }}>{grades.map((grade) => <option key={grade}>{grade}</option>)}</select></Field>
                  <Field label="পরীক্ষার তারিখ"><input name="date" type="date" /></Field>
                </div>
                <div className="marks-setup-heading"><div><strong>{examDraftGrade} শ্রেণির বিষয় ও নম্বর বিভাজন</strong><span>প্রতিটি বিষয়ে ধারাবাহিক ও প্রান্তিক মূল্যায়নের পূর্ণমান আলাদাভাবে নির্ধারণ করুন।</span></div><button type="button" className="text-button" onClick={() => setActiveTab("subjects")}>বিষয় সেটআপ →</button></div>
                {(data.gradeSubjects[examDraftGrade] || []).length ? <div className="table-wrap"><table className="setup-marks-table"><thead><tr><th>বিষয়</th><th>ধারাবাহিক মূল্যায়ন / পূর্ণমান</th><th>প্রান্তিক মূল্যায়ন / পূর্ণমান</th><th>মোট পূর্ণমান</th></tr></thead><tbody>{(data.gradeSubjects[examDraftGrade] || []).map((subject) => {
                  const breakdown = examDraftBreakdown[subject.id] || { continuousMax: 50, terminalMax: 50 };
                  return <tr key={subject.id}><td><strong>{subject.name}</strong></td><td><input className="mark-input setup-mark-input" name={`continuous-${subject.id}`} type="number" min="0" step="any" value={breakdown.continuousMax} aria-label={`${subject.name} ধারাবাহিক মূল্যায়নের পূর্ণমান`} onChange={(event) => setExamDraftBreakdown((previous) => ({ ...previous, [subject.id]: { ...breakdown, continuousMax: event.target.value === "" ? "" : Number(event.target.value) } }))} /></td><td><input className="mark-input setup-mark-input" name={`terminal-${subject.id}`} type="number" min="0" step="any" value={breakdown.terminalMax} aria-label={`${subject.name} প্রান্তিক মূল্যায়নের পূর্ণমান`} onChange={(event) => setExamDraftBreakdown((previous) => ({ ...previous, [subject.id]: { ...breakdown, terminalMax: event.target.value === "" ? "" : Number(event.target.value) } }))} /></td><td className="total-cell">{(Number(breakdown.continuousMax) || 0) + (Number(breakdown.terminalMax) || 0)}</td></tr>;
                })}</tbody></table></div> : <EmptyState message={`${examDraftGrade} শ্রেণির জন্য কোনো বিষয় সেট করা নেই। বিষয় সেটআপে আগে বিষয় যোগ করুন।`} />}
                <div className="form-actions"><button type="button" className="button secondary" onClick={() => setExamForm(false)}>বাতিল</button><button className="button primary" disabled={!(data.gradeSubjects[examDraftGrade] || []).length}><Save size={16} /> পরীক্ষা সেটআপ সংরক্ষণ</button></div>
              </form>}
              {!data.exams.length ? <EmptyState message="এখনো কোনো পরীক্ষা তৈরি হয়নি। শুরু করতে “পরীক্ষা তৈরি” চাপুন।" /> : <>
                <div className="exam-picker"><Field label="পরীক্ষা"><select value={selectedExam || data.exams[0].id} onChange={(event) => setSelectedExam(event.target.value)}>{data.exams.map((exam) => <option value={exam.id} key={exam.id}>{exam.name} · {exam.grade} · {exam.year}</option>)}</select></Field></div>
                {(() => {
                  const exam = data.exams.find((item) => item.id === (selectedExam || data.exams[0]?.id));
                  if (!exam) return null;
                  const examStudents = studentsForExam(exam, data.students, data.promotions);
                  return <>
                    <div className="exam-info"><div><Award size={19} /><span><strong>{exam.name}</strong><small>{exam.grade} শ্রেণি · {exam.year}{exam.date ? ` · ${exam.date}` : ""}</small></span></div><span className="pill">{exam.subjects.length} বিষয় · {exam.type || "পরীক্ষা"}</span></div>
                    <div className="table-wrap"><table className="marks-table"><thead><tr><th rowSpan="2">রোল</th><th rowSpan="2">শিক্ষার্থী</th>{exam.subjects.map((subject) => <th key={subject.id} colSpan="2">{subject.name}<small>পূর্ণমান {subject.continuousMax + subject.terminalMax}</small></th>)}<th rowSpan="2">মোট</th><th rowSpan="2">গড়</th></tr><tr>{exam.subjects.map((subject) => <React.Fragment key={subject.id}><th>ধারাবাহিক<small>/{subject.continuousMax}</small></th><th>প্রান্তিক<small>/{subject.terminalMax}</small></th></React.Fragment>)}</tr></thead><tbody>{examStudents.map((student) => {
                      const marks = exam.marks[student.id] || {};
                      const components = exam.subjects.flatMap((subject) => {
                        const subjectMarks = marks[subject.id] || {};
                        return [
                          { subject, part: "continuous", label: "ধারাবাহিক", maximum: subject.continuousMax, value: subjectMarks.continuous },
                          { subject, part: "terminal", label: "প্রান্তিক", maximum: subject.terminalMax, value: subjectMarks.terminal },
                        ];
                      });
                      const total = components.reduce((sum, part) => sum + (Number(part.value) || 0), 0);
                      const maximum = exam.subjects.reduce((sum, subject) => sum + subject.continuousMax + subject.terminalMax, 0);
                      const complete = components.every((part) => part.maximum === 0 || (part.value !== undefined && part.value !== ""));
                      const average = maximum ? Math.round((total / maximum) * 100) : 0;
                      return <tr key={student.id}><td className="roll-cell">{student.roll}</td><td><strong>{student.name}</strong></td>{components.map((part) => <td key={`${part.subject.id}-${part.part}`}><input className="mark-input" aria-label={`${student.name}, ${part.subject.name}, ${part.label} নম্বর`} type="number" min="0" max={part.maximum} step="any" disabled={part.maximum === 0} value={part.value ?? (part.maximum === 0 ? 0 : "")} onChange={(event) => updateMark(exam.id, student.id, part.subject.id, part.part, event.target.value)} /></td>)}<td className="total-cell">{total} / {maximum}</td><td><span className={`pill ${complete && average >= 33 ? "success-pill" : complete ? "muted-pill" : ""}`}>{complete ? `${average}%` : "অসম্পূর্ণ"}</span></td></tr>;
                    })}</tbody></table>{!examStudents.length && <EmptyState message={`${exam.grade} শ্রেণিতে কোনো সক্রিয় শিক্ষার্থী নেই।`} />}</div>
                    <p className="helper-text">প্রতিটি নম্বরের সর্বোচ্চ মান পরীক্ষা সেটআপে নির্ধারিত। মোট ও গড় পরীক্ষার সব বিষয়ের পূর্ণমান অনুযায়ী গণনা হয়।</p>
                  </>;
                })()}
              </>}
            </section>
          )}

          {activeTab === "notices" && (
            <section className="panel"><div className="panel-heading"><div><h3>বিদ্যালয়ের নোটিশ</h3><p>জরুরি ঘোষণা ও তথ্য সংরক্ষণ করুন</p></div><button className="button primary" onClick={() => setNoticeForm(!noticeForm)}><Plus size={17} /> নোটিশ যোগ</button></div>
              {noticeForm && <form className="form-card" onSubmit={saveNotice}><div className="form-heading"><strong>নতুন নোটিশ</strong><button type="button" className="icon-button" onClick={() => setNoticeForm(false)}><X size={17} /></button></div><div className="form-grid"><Field label="শিরোনাম *" className="wide-field"><input name="title" required /></Field><Field label="বিবরণ *" className="wide-field"><textarea name="body" rows="4" required /></Field></div><div className="form-actions"><button type="button" className="button secondary" onClick={() => setNoticeForm(false)}>বাতিল</button><button className="button primary"><Save size={16} /> প্রকাশ</button></div></form>}
              <div className="notice-list">{data.notices.map((item) => <article className="notice-card" key={item.id}><div className="notice-card-icon"><Bell size={19} /></div><div className="notice-card-body"><div className="notice-card-title"><h4>{item.title}</h4><span>{item.date}</span></div><p>{item.body}</p></div><button className="icon-button danger no-print" aria-label="নোটিশ মুছুন" onClick={() => { if (window.confirm("এই নোটিশটি মুছবেন?")) update((previous) => ({ ...previous, notices: previous.notices.filter((noticeItem) => noticeItem.id !== item.id) })); }}><Trash2 size={16} /></button></article>)}{!data.notices.length && <EmptyState message="এখনো কোনো নোটিশ নেই।" />}</div>
            </section>
          )}

          {activeTab === "documents" && (
            <section className="panel"><div className="panel-heading"><div><h3>প্রিন্ট ও রিপোর্ট</h3><p>প্রয়োজনীয় তালিকা ও নথি কাগজে প্রিন্ট করুন</p></div><button className="button primary" onClick={printPage}><Printer size={17} /> বর্তমান রিপোর্ট প্রিন্ট</button></div>
              <div className="report-grid">
                <div className="report-card"><div className="report-icon green-tone"><Users size={21} /></div><div><strong>শিক্ষার্থী তালিকা</strong><p>শ্রেণি, রোল, অভিভাবক ও যোগাযোগসহ তালিকা।</p><button className="text-button" onClick={() => setActiveTab("students")}>তালিকা খুলুন →</button></div></div>
                <div className="report-card"><div className="report-icon blue-tone"><ClipboardCheck size={21} /></div><div><strong>উপস্থিতি শিট</strong><p>তারিখ ও শ্রেণি অনুযায়ী উপস্থিতি রিপোর্ট।</p><button className="text-button" onClick={() => setActiveTab("attendance")}>উপস্থিতি খুলুন →</button></div></div>
                <div className="report-card"><div className="report-icon violet-tone"><Award size={21} /></div><div><strong>পরীক্ষার ফলাফল</strong><p>বিষয়ভিত্তিক নম্বর, মোট ও গড়ের তালিকা।</p><button className="text-button" onClick={() => setActiveTab("exams")}>ফলাফল খুলুন →</button></div></div>
                <div className="report-card"><div className="report-icon amber-tone"><UserRound size={21} /></div><div><strong>প্রবেশপত্র / আসন তালিকা</strong><p>পরীক্ষার শিক্ষার্থী তালিকা প্রিন্ট করে প্রয়োজনীয় তথ্য হাতে যোগ করুন।</p><button className="text-button" onClick={() => setActiveTab("students")}>শিক্ষার্থী তালিকা খুলুন →</button></div></div>
                <div className="report-card"><div className="report-icon blue-tone"><CalendarDays size={21} /></div><div><strong>উপস্থিতি রিপোর্ট</strong><p>নির্বাচিত সময়কালের উপস্থিতি PDF বা CSV-তে নিন।</p><button className="text-button" onClick={() => setActiveTab("attendance-report")}>রিপোর্ট খুলুন →</button></div></div>
                <div className="report-card"><div className="report-icon amber-tone"><ReceiptText size={21} /></div><div><strong>ফি সংগ্রহের রিপোর্ট</strong><p>জমার রসিদ এবং ফি সংগ্রহের মোট হিসাব দেখুন।</p><button className="text-button" onClick={() => setActiveTab("fees")}>ফি মডিউল খুলুন →</button></div></div>
                <div className="report-card"><div className="report-icon violet-tone"><ContactRound size={21} /></div><div><strong>প্রত্যয়নপত্র ও ছাড়পত্র</strong><p>শিক্ষার্থীর তথ্য থেকে প্রত্যয়নপত্র বা ছাড়পত্র তৈরি ও প্রিন্ট করুন।</p><button className="text-button" onClick={() => { setPrintType("attestation"); setActiveTab("printables"); }}>নথি তৈরি করুন →</button></div></div>
                <div className="report-card"><div className="report-icon green-tone"><ArrowRightLeft size={21} /></div><div><strong>শিক্ষাবর্ষ প্রমোশন</strong><p>সকল শ্রেণির শিক্ষার্থীকে পরবর্তী শিক্ষাবর্ষে উত্তীর্ণ করুন।</p><button className="text-button" onClick={() => setActiveTab("promotions")}>প্রমোশন খুলুন →</button></div></div>
                <div className="report-card"><div className="report-icon amber-tone"><NotebookPen size={21} /></div><div><strong>বাড়ির কাজ</strong><p>বাড়ির কাজের রেকর্ড ও শিক্ষার্থীদের জমার অবস্থা দেখুন।</p><button className="text-button" onClick={() => setActiveTab("homework")}>রেকর্ড খুলুন →</button></div></div>
              </div>
              <div className="print-note"><Printer size={18} /><span>প্রিন্ট বাটনে চাপার পর ব্রাউজারের প্রিন্ট ডায়ালগ থেকে প্রিন্টার বা “Save as PDF” নির্বাচন করুন।</span></div>
            </section>
          )}

          {activeTab === "printables" && (
            <section className="panel printable-panel">
              <div className="panel-heading"><div><h3>প্রবেশপত্র, প্রত্যয়নপত্র ও ছাড়পত্র</h3><p>শিক্ষার্থীর তথ্য থেকে প্রিন্টযোগ্য বিদ্যালয় নথি তৈরি করুন</p></div><button className="button primary print-button" onClick={printPage} disabled={!printableDocumentStudents.length || (printType === "admit" && !currentPrintExam) || (currentPrintExam && ["admit", "certificate"].includes(printType) && !printExamMatchesGrade)}><Printer size={16} /> {printType === "admit" ? "প্রবেশপত্র প্রিন্ট" : printType === "certificate" ? "ফলাফল সনদ প্রিন্ট" : printType === "attestation" ? "প্রত্যয়নপত্র প্রিন্ট" : "ছাড়পত্র প্রিন্ট"}</button></div>
              <div className="filter-bar printable-filters">
                <Field label="নথির ধরন"><select value={printType} onChange={(event) => { setPrintType(event.target.value); setPrintStudentId(""); }}><option value="admit">পরীক্ষার প্রবেশপত্র</option><option value="certificate">ফলাফল / অংশগ্রহণ সনদ</option><option value="attestation">প্রত্যয়নপত্র</option><option value="transfer">ছাড়পত্র</option></select></Field>
                <Field label="শ্রেণি"><select value={printGrade} onChange={(event) => setPrintGrade(event.target.value)}>{grades.map((grade) => <option key={grade}>{grade}</option>)}</select></Field>
                {printType !== "admit" && <Field label="শিক্ষার্থী"><select value={printStudentId} onChange={(event) => setPrintStudentId(event.target.value)}><option value="">এই শ্রেণির সব শিক্ষার্থী</option>{printableStudents.map((student) => <option key={student.id} value={student.id}>{student.name} · রোল {student.roll}</option>)}</select></Field>}
                {["admit", "certificate"].includes(printType) && <Field label="পরীক্ষা"><select value={printExam || currentPrintExam?.id || ""} onChange={(event) => { const exam = data.exams.find((item) => item.id === event.target.value); setPrintExam(event.target.value); if (exam) setPrintGrade(exam.grade); }}><option value="">পরীক্ষা নির্বাচন</option>{data.exams.map((exam) => <option key={exam.id} value={exam.id}>{exam.name} · {exam.grade} · {exam.year}</option>)}</select></Field>}
                {["attestation", "transfer"].includes(printType) && <>
                  <Field label="নথি নম্বর"><input value={documentNumber} onChange={(event) => setDocumentNumber(event.target.value)} /></Field>
                  <Field label="প্রদানের তারিখ"><input type="date" value={documentIssueDate} onChange={(event) => setDocumentIssueDate(event.target.value)} /></Field>
                  <Field label={printType === "transfer" ? "ছাড়পত্রের কারণ / মন্তব্য" : "কোন কাজে প্রয়োজন / মন্তব্য"} className="wide-field"><textarea rows="2" value={documentReason} onChange={(event) => setDocumentReason(event.target.value)} /></Field>
                </>}
              </div>
              {printType === "admit" && !currentPrintExam && <div className="inline-error">প্রবেশপত্রের জন্য “পরীক্ষা ও ফলাফল” অংশে পরীক্ষা তৈরি করুন।</div>}
              {["admit", "certificate"].includes(printType) && currentPrintExam && !printExamMatchesGrade && <div className="inline-error">নির্বাচিত পরীক্ষা {currentPrintExam.grade} শ্রেণির; নথির জন্য পরীক্ষার শ্রেণি নির্বাচন করুন।</div>}
              {!printableDocumentStudents.length && <EmptyState message={`${printGrade} শ্রেণিতে নির্বাচিত নথির জন্য কোনো সক্রিয় শিক্ষার্থী পাওয়া যায়নি।`} />}
              {!!printableDocumentStudents.length && <div className="print-document-set">
                <div className="report-print-heading"><h2>{data.school.name || "বিদ্যালয়"} — {printType === "admit" ? "প্রবেশপত্র" : printType === "certificate" ? "ফলাফল / অংশগ্রহণ সনদ" : printType === "attestation" ? "প্রত্যয়নপত্র" : "ছাড়পত্র"}</h2><p>{currentPrintExam?.name || "শ্রেণি"} · {printGrade} শ্রেণি · শিক্ষাবর্ষ {currentPrintExam?.year || data.school.academicYear}</p></div>
                {printableDocumentStudents.map((student) => {
                  const marks = currentPrintExam?.marks?.[student.id] || {};
                  const printSubjects = currentPrintExam?.subjects || [];
                  const scored = printSubjects.flatMap((subject) => {
                    const subjectMarks = marks[subject.id] || {};
                    return [
                      { value: subjectMarks.continuous, maximum: subject.continuousMax },
                      { value: subjectMarks.terminal, maximum: subject.terminalMax },
                    ];
                  });
                  const total = scored.reduce((sum, part) => sum + (Number(part.value) || 0), 0);
                  const maximum = printSubjects.reduce((sum, subject) => sum + subject.continuousMax + subject.terminalMax, 0);
                  const complete = scored.every((part) => part.maximum === 0 || (part.value !== undefined && part.value !== ""));
                  const average = maximum ? Math.round((total / maximum) * 100) : 0;
                  return <article className={`print-document ${printType === "certificate" || printType === "attestation" || printType === "transfer" ? "certificate-document" : "admit-document"} ${printType === "transfer" ? "transfer-document" : ""}`} key={student.id}>
                    <div className={`document-school ${printType === "admit" ? "" : "official-document-school"}`}><div className="document-emblem"><GraduationCap size={27} /></div><div><strong>{data.school.name || "বিদ্যালয়ের নাম"}</strong><span>{data.school.address || "বিদ্যালয়ের ঠিকানা"}</span><small>{data.school.eiin ? `EIIN: ${data.school.eiin} · ` : ""}{data.school.phone ? `ফোন: ${data.school.phone}` : ""}</small></div></div>
                    {printType === "admit" ? <>
                      <div className="document-title"><span>পরীক্ষা প্রবেশপত্র</span><small>{currentPrintExam?.name || "পরীক্ষা"} · {currentPrintExam?.year || data.school.academicYear}</small></div>
                      <div className="admit-detail"><div><span>শিক্ষার্থীর নাম</span><strong>{student.name}</strong></div><div><span>রোল</span><strong>{student.roll}</strong></div><div><span>শ্রেণি / শাখা</span><strong>{student.grade}{student.section ? ` / ${student.section}` : ""}</strong></div><div><span>শিক্ষার্থী আইডি</span><strong>{student.studentId || "—"}</strong></div><div><span>পরীক্ষার তারিখ</span><strong>{currentPrintExam?.date || "প্রধান শিক্ষক কর্তৃক নির্ধারিত"}</strong></div><div><span>অভিভাবক</span><strong>{student.guardian || "—"}</strong></div></div>
                      <div className="subject-list"><strong>পরীক্ষার বিষয়</strong><div>{currentPrintExam?.grade === student.grade ? currentPrintExam.subjects.map((subject, index) => <span key={subject.id}>{index + 1}. {subject.name} (ধারাবাহিক {subject.continuousMax} + প্রান্তিক {subject.terminalMax})</span>) : <span>{currentPrintExam ? `পরীক্ষাটি ${currentPrintExam.grade} শ্রেণির জন্য নির্ধারিত।` : "প্রবেশপত্র তৈরির জন্য পরীক্ষা নির্বাচন করুন।"}</span>}</div></div>
                      <p className="document-instruction">পরীক্ষা শুরুর অন্তত ১৫ মিনিট আগে আসন গ্রহণ করতে হবে। প্রবেশপত্র সঙ্গে আনুন।</p>
                    </> : printType === "certificate" ? <>
                      <div className="certificate-heading"><span>ফলাফল সনদ</span><small>সনদ নং: {String(student.roll).replace(/\s/g, "")}-{currentPrintExam?.year || data.school.academicYear} · প্রদানের তারিখ: {documentIssueDate}</small></div>
                      <StudentDocumentIdentity student={student} />
                      <p className="certificate-copy">এই মর্মে সনদ প্রদান করা যাচ্ছে যে, উপরোক্ত শিক্ষার্থী <strong>{currentPrintExam?.name || "বিদ্যালয়ের শিক্ষাবর্ষ"}</strong>-এ {currentPrintExam?.grade === student.grade ? "অংশগ্রহণ করেছে" : "বিদ্যালয়ের শিক্ষার্থী হিসেবে অধ্যয়ন করেছে"}। এই সনদে উল্লিখিত তথ্য বিদ্যালয়ের নথির ভিত্তিতে প্রদান করা হলো।</p>
                      <div className="certificate-result"><span>পরীক্ষার ফলাফল</span><strong>{complete && maximum ? `${total} / ${maximum} · গড় ${average}%` : "ফলাফল নথিভুক্ত হয়নি"}</strong></div>
                      <p className="certificate-copy">তার শিক্ষাজীবনের উত্তরোত্তর সাফল্য কামনা করি।</p>
                    </> : printType === "attestation" ? <>
                      <div className="certificate-heading"><span>প্রত্যয়নপত্র</span><small>স্মারক নং: {documentNumber}-{String(student.roll).replace(/\s/g, "")} · তারিখ: {documentIssueDate}</small></div>
                      <StudentDocumentIdentity student={student} />
                      <p className="certificate-copy">এই মর্মে প্রত্যয়ন করা যাচ্ছে যে, উপরোক্ত শিক্ষার্থী এই বিদ্যালয়ের {student.status === "স্নাতক" ? "প্রাক্তন শিক্ষার্থী" : student.status === "নিষ্ক্রিয়" ? "সাবেক শিক্ষার্থী" : "নিয়মিত শিক্ষার্থী"}। তার শিক্ষার্থী পরিচিতি ও ঠিকানার তথ্য বিদ্যালয়ের ভর্তি রেজিস্টার অনুযায়ী উপরে উল্লেখ করা হলো।</p>
                      {documentReason && <p className="certificate-copy">প্রত্যয়নপত্রটি <strong>{documentReason}</strong> প্রয়োজনে প্রদান করা হলো।</p>}
                      <p className="certificate-copy">বিদ্যালয়ের সংরক্ষিত নথির সঙ্গে উল্লিখিত তথ্য যাচাই করে এই প্রত্যয়নপত্র প্রদান করা হলো।</p>
                    </> : <>
                      <div className="certificate-heading"><span>ছাড়পত্র</span><small>স্মারক নং: {documentNumber}-{String(student.roll).replace(/\s/g, "")} · প্রদানের তারিখ: {documentIssueDate}</small></div>
                      <StudentDocumentIdentity student={student} />
                      <p className="certificate-copy">এই মর্মে প্রত্যয়ন করা যাচ্ছে যে, উপরোক্ত শিক্ষার্থী এই বিদ্যালয়ে {student.grade} শ্রেণিতে অধ্যয়নরত ছিল। বিদ্যালয়ের নথি অনুযায়ী তার ভর্তির তারিখ <strong>{student.admissionDate || "নথিতে উল্লেখ নেই"}</strong>।</p>
                      <p className="certificate-copy">{documentReason ? <>অভিভাবকের আবেদনে <strong>{documentReason}</strong> কারণে তাকে এই ছাড়পত্র প্রদান করা হলো।</> : "অভিভাবকের আবেদনের প্রেক্ষিতে তাকে এই ছাড়পত্র প্রদান করা হলো।"}</p>
                      <p className="certificate-copy">তার ভবিষ্যৎ শিক্ষাজীবনের সর্বাঙ্গীণ সাফল্য কামনা করি।</p>
                    </>}
                    <div className="document-signatures"><div><span>শ্রেণি শিক্ষকের স্বাক্ষর</span></div><div><span>প্রধান শিক্ষক</span><strong>{data.school.headTeacher || ""}</strong><small>স্বাক্ষর ও সিল</small></div></div>
                  </article>;
                })}
              </div>}
              <p className="helper-text no-print">প্রিন্ট ডায়ালগে কাগজের আকার A4 নির্বাচন করুন। “সব শিক্ষার্থী” বেছে নিলে প্রত্যেকের জন্য আলাদা পৃষ্ঠা তৈরি হবে। নথির নম্বর/তারিখ পর্যালোচনা করে তারপর প্রিন্ট করুন।</p>
            </section>
          )}

          {activeTab === "school" && (
            <section className="panel profile-panel"><div className="panel-heading"><div><h3>বিদ্যালয়ের পরিচিতি</h3><p>এই তথ্য রিপোর্ট ও অ্যাপের শিরোনামে ব্যবহৃত হবে</p></div><span className="pill success-pill"><ShieldCheck size={14} />{cloudEnabled ? "স্কুলের ক্লাউডে" : "শুধু এই ডিভাইসে"}</span></div>
              <form onSubmit={saveSchool}><div className="form-grid profile-grid"><Field label="বিদ্যালয়ের নাম"><input name="name" defaultValue={data.school.name} placeholder="বিদ্যালয়ের পূর্ণ নাম" /></Field><Field label="EIIN / বিদ্যালয় কোড"><input name="eiin" defaultValue={data.school.eiin} /></Field><Field label="প্রধান শিক্ষকের নাম"><input name="headTeacher" defaultValue={data.school.headTeacher} /></Field><Field label="যোগাযোগ নম্বর"><input name="phone" type="tel" defaultValue={data.school.phone} /></Field><Field label="শিক্ষাবর্ষ"><input name="academicYear" defaultValue={data.school.academicYear} /></Field><Field label="ঠিকানা"><input name="address" defaultValue={data.school.address} /></Field></div><div className="form-actions"><button className="button primary"><Save size={16} /> তথ্য সংরক্ষণ</button></div></form>
              <div className="backup-settings"><div><Archive size={20} /><div><strong>তথ্য ব্যাকআপ ও পুনরুদ্ধার</strong><p>ব্যাকআপ ফাইল এই ডিভাইসের বাইরে নিরাপদ স্থানে রাখুন। পুনরুদ্ধার করলে বর্তমান ডেটা প্রতিস্থাপিত হবে।</p></div></div><div className="heading-actions"><button className="button secondary" onClick={exportBackup}><Download size={16} /> ব্যাকআপ ডাউনলোড</button><label className="button secondary file-button"><UploadIcon /> ব্যাকআপ পুনরুদ্ধার<input type="file" accept=".json,application/json" onChange={importBackup} /></label></div></div>
            </section>
          )}
        </main>
        <footer className="footer"><span>বিদ্যালয় ব্যবস্থাপনা · {cloudEnabled ? "অনলাইন সংস্করণ" : "অফলাইন সংস্করণ"}</span><span>{cloudEnabled ? <Cloud size={14} /> : <WifiOff size={14} />}{cloudEnabled ? "স্কুলের ক্লাউডে সংরক্ষিত" : "কোনো তথ্য অনলাইনে পাঠানো হয় না"}</span></footer>
      </div>
    </div>
  );
}

function UploadIcon() {
  return <Download size={16} className="upload-rotate" />;
}

function dateInputValue(date = new Date()) {
  const localDate = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return localDate.toISOString().slice(0, 10);
}

function SuperAdminPanel({ admin, requests, error, onRefresh, onReview, onLogout }) {
  const pendingRequests = requests.filter((request) => request.status === "pending");
  const todayValue = dateInputValue();
  return <main className="login-screen">
    <section className="login-card super-admin-card">
      <div className="login-mark"><ShieldCheck size={32} /></div>
      <span className="eyebrow login-eyebrow">প্ল্যাটফর্ম নিয়ন্ত্রণ</span>
      <h1>স্কুল ও সাবস্ক্রিপশন</h1>
      <p>{admin.email} · অনুমোদনের অপেক্ষায় {pendingRequests.length}টি আবেদন</p>
      <div className="heading-actions">
        <button className="button secondary" onClick={onRefresh}><RotateCcw size={15} /> হালনাগাদ</button>
        <button className="button quiet" onClick={onLogout}><LogOut size={15} /> লগআউট</button>
      </div>
      {error && <div className="inline-error" role="alert">{error}</div>}
      {requests.length === 0 ? <EmptyState message="এখনো কোনো স্কুল নিবন্ধনের আবেদন নেই।" /> : <div className="approval-list">
        {requests.map((request) => <article className="approval-card" key={request.slug}>
          <div className="panel-heading">
            <div><h3>{request.schoolName}</h3><p>Slug: {request.slug} · আবেদনকারী: {request.adminName} ({request.email || request.username || "—"})</p></div>
            <span className={`pill ${request.status === "rejected" ? "danger-pill" : request.status === "approved" && request.subscriptionEndsOn >= todayValue ? "success-pill" : ""}`}>
              {request.status === "pending" ? "অপেক্ষমাণ" : request.status === "rejected" ? "প্রত্যাখ্যাত" : request.subscriptionEndsOn >= todayValue ? "সক্রিয়" : "মেয়াদোত্তীর্ণ"}
            </span>
          </div>
          {request.status !== "rejected" && <form className="subscription-activation" onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            onReview(request.slug, true, String(form.get("subscriptionEndsOn") || ""));
          }}>
            <Field label="সাবস্ক্রিপশনের মেয়াদ শেষ *"><input type="date" name="subscriptionEndsOn" min={todayValue} defaultValue={request.subscriptionEndsOn || ""} required /></Field>
            <div className="heading-actions">
              <button className="button primary"><Check size={15} /> {request.status === "pending" ? "তারিখ দিয়ে সক্রিয় করুন" : "তারিখ হালনাগাদ করুন"}</button>
              {request.status === "pending" && <button className="button secondary" type="button" onClick={() => onReview(request.slug, false)}><X size={15} /> প্রত্যাখ্যান</button>}
            </div>
          </form>}
        </article>)}
      </div>}
      <div className="login-offline"><ShieldCheck size={15} />Super-admin অনুমতি Firebase Auth custom claim দিয়ে যাচাই হয়।</div>
    </section>
  </main>;
}

function SearchBox({ value, onChange, placeholder }) {
  return <label className="search-box"><Search size={17} /><input value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} /></label>;
}

function StatCard({ icon: Icon, label, value, tone }) {
  return <article className="stat-card"><div className={`stat-icon ${tone}-tone`}><Icon size={20} /></div><div><span>{label}</span><strong>{value}</strong></div></article>;
}

function QuickAction({ icon: Icon, label, onClick }) {
  return <button className="quick-action" onClick={onClick}><span><Icon size={19} /></span><strong>{label}</strong><ChevronRight size={16} /></button>;
}

export default App;
