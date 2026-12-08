import React, { useEffect, useState } from "react";
import { Cloud, Download, GraduationCap, LockKeyhole, ShieldCheck, WifiOff } from "lucide-react";

function Field({ label, children }) {
  return <label className="field"><span>{label}</span>{children}</label>;
}

export default function LoginScreen({
  isSetup,
  schoolName,
  error,
  notice,
  onSubmit,
  onRegister,
  onSuperAdminLogin,
  pendingSignup,
  onResendVerification,
  onResetPassword,
  cloudMode,
  canInstall,
  onInstall,
}) {
  const [creatingTenant, setCreatingTenant] = useState(false);
  const [superAdminMode, setSuperAdminMode] = useState(false);

  useEffect(() => {
    if (cloudMode && pendingSignup) setCreatingTenant(true);
  }, [cloudMode, pendingSignup]);

  const handleSubmit = superAdminMode
    ? onSuperAdminLogin
    : cloudMode && creatingTenant
      ? async (event) => {
          const form = event.currentTarget;
          const submitted = await onRegister(event);
          if (submitted) {
            form.reset();
            setCreatingTenant(false);
          }
        }
      : onSubmit;
  const pendingSignupForm = cloudMode && creatingTenant && Boolean(pendingSignup);

  return <main className="login-screen">
    <form className="login-card" onSubmit={handleSubmit}>
      <div className="login-mark"><GraduationCap size={32} /></div>
      <span className="eyebrow login-eyebrow">{superAdminMode ? "প্ল্যাটফর্ম নিয়ন্ত্রণ" : cloudMode ? "অনলাইন বিদ্যালয় ব্যবস্থাপনা" : schoolName || "অফলাইন বিদ্যালয় ব্যবস্থাপনা"}</span>
      <h1>{superAdminMode ? "সুপার অ্যাডমিন লগইন" : cloudMode ? creatingTenant ? pendingSignupForm ? "ইমেইল যাচাই করুন" : "স্কুল নিবন্ধন" : "স্কুল অ্যাকাউন্টে লগইন" : isSetup ? "প্রথম অ্যাডমিন অ্যাকাউন্ট তৈরি করুন" : "শিক্ষক লগইন"}</h1>
      {superAdminMode
        ? <Field label="ইমেইল *"><input name="superAdminEmail" type="email" required autoComplete="username" /></Field>
        : cloudMode && <Field label="স্কুল slug *"><input name="schoolSlug" required minLength="3" maxLength="32" pattern="[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])" placeholder="যেমন: uttara-primary" autoComplete="organization" defaultValue={pendingSignup?.slug || ""} /></Field>}
      {cloudMode && creatingTenant && !superAdminMode && <Field label="বিদ্যালয়ের নাম *"><input name="schoolName" required autoComplete="organization-title" defaultValue={pendingSignup?.schoolName || ""} /></Field>}
      {(cloudMode && creatingTenant && !superAdminMode || !cloudMode && isSetup) && <Field label={cloudMode ? "অ্যাডমিনের নাম *" : "আপনার নাম *"}><input name="name" required autoComplete="name" defaultValue={pendingSignup?.name || ""} /></Field>}
      {cloudMode && creatingTenant && !superAdminMode && <Field label="ইমেইল *"><input name="email" type="email" required autoComplete="email" defaultValue={pendingSignup?.email || ""} /></Field>}
      {!superAdminMode && !cloudMode && <Field label="ইউজারনেম *"><input name="login" required autoComplete="username" /></Field>}
      {cloudMode && !creatingTenant && !superAdminMode && <Field label="ইমেইল / শিক্ষক ইউজারনেম *"><input name="login" required autoComplete="username" /></Field>}
      <Field label="পাসওয়ার্ড (কমপক্ষে ৮ অক্ষর) *"><input name="password" type="password" minLength={pendingSignupForm ? undefined : "8"} required={!pendingSignupForm} autoComplete={(superAdminMode || cloudMode && !creatingTenant || !cloudMode && !isSetup) ? "current-password" : "new-password"} /></Field>
      {error && <div className="inline-error" role="alert">{error}</div>}
      {notice && <div className="approval-notice" role="status">{notice}</div>}
      <button className="button primary login-submit">{superAdminMode ? <ShieldCheck size={16} /> : cloudMode && creatingTenant ? <Cloud size={16} /> : <LockKeyhole size={16} />}{superAdminMode ? "সুপার অ্যাডমিন লগইন" : cloudMode ? creatingTenant ? pendingSignupForm ? "যাচাই করে আবেদন পাঠান" : "সাইন আপ ও verification পাঠান" : "লগইন" : isSetup ? "অ্যাডমিন তৈরি ও প্রবেশ" : "লগইন"}</button>
      {pendingSignupForm && <button className="text-button login-mode-toggle" type="button" onClick={onResendVerification}>verification ইমেইল আবার পাঠান</button>}
      {cloudMode && !creatingTenant && !superAdminMode && <button className="text-button login-mode-toggle" type="button" onClick={(event) => {
        const form = new FormData(event.currentTarget.form);
        onResetPassword(String(form.get("login") || "").trim());
      }}>পাসওয়ার্ড ভুলে গেছেন?</button>}
      {cloudMode && !superAdminMode && <button className="text-button login-mode-toggle" type="button" onClick={() => setCreatingTenant((value) => !value)}>{creatingTenant ? "আগে থেকেই স্কুল আছে? লগইন করুন" : "নতুন স্কুলের জন্য নিবন্ধনের আবেদন করুন"}</button>}
      {cloudMode && <button className="text-button login-mode-toggle" type="button" onClick={() => setSuperAdminMode((value) => !value)}>{superAdminMode ? "স্কুল লগইনে ফিরুন" : "সুপার অ্যাডমিন"}</button>}
      {canInstall && <button className="button secondary login-install" type="button" onClick={onInstall}><Download size={16} /> অ্যাপ ইনস্টল করুন</button>}
      <div className="login-offline">{cloudMode ? <Cloud size={15} /> : <WifiOff size={15} />}{cloudMode ? "স্কুল নিবন্ধন সুপার অ্যাডমিন অনুমোদনের পর সক্রিয় হবে।" : "লগইন তথ্য ডিভাইসেই সংরক্ষিত থাকে; ইন্টারনেট প্রয়োজন নেই।"}</div>
    </form>
  </main>;
}
