import { spawnSync } from "node:child_process";
import { writeFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const args = process.argv.slice(2);
const projectIndex = args.indexOf("--project");
const projectId = projectIndex >= 0 ? args[projectIndex + 1] : process.env.FIREBASE_PROJECT_ID;

if (!projectId) {
  console.error("ব্যবহার: npm run setup-production -- --project FIREBASE_PROJECT_ID");
  process.exitCode = 1;
} else {
  const run = (command, commandArgs) => {
    const result = spawnSync(command, commandArgs, { stdio: "inherit", shell: process.platform === "win32" });
    if (result.status !== 0) process.exit(result.status || 1);
  };

  run("gcloud", ["services", "enable",
    "firebase.googleapis.com",
    "firestore.googleapis.com",
    "identitytoolkit.googleapis.com",
    "cloudfunctions.googleapis.com",
    "cloudbuild.googleapis.com",
    "run.googleapis.com",
    "artifactregistry.googleapis.com",
    "logging.googleapis.com",
    "monitoring.googleapis.com",
    `--project=${projectId}`,
  ]);

  run("gcloud", ["logging", "metrics", "create", "school_management_function_errors",
    "--description=Cloud Function error log count",
    `--log-filter=resource.type="cloud_function" AND severity>=ERROR`,
    `--project=${projectId}`,
  ]);

  const policyPath = join(tmpdir(), `school-management-alert-${projectId}.json`);
  writeFileSync(policyPath, JSON.stringify({
    displayName: "School Management Cloud Function Errors",
    combiner: "OR",
    conditions: [{
      displayName: "Cloud Function error count",
      conditionThreshold: {
        filter: `metric.type="logging.googleapis.com/user/school_management_function_errors" resource.type="cloud_function"`,
        comparison: "COMPARISON_GT",
        thresholdValue: 5,
        duration: "300s",
        aggregations: [{
          alignmentPeriod: "300s",
          perSeriesAligner: "ALIGN_COUNT",
        }],
      },
    }],
    alertStrategy: { autoClose: "86400s" },
  }));
  run("gcloud", ["alpha", "monitoring", "policies", "create",
    `--project=${projectId}`,
    `--policy-from-file=${policyPath}`,
  ]);
  unlinkSync(policyPath);

  console.log(`Production APIs enabled and error log metric created for ${projectId}.`);
  console.log("Firebase Console-এ App Check reCAPTCHA v3 key তৈরি করে VITE_FIREBASE_APP_CHECK_RECAPTCHA_V3_SITE_KEY সেট করুন:");
  console.log("https://console.firebase.google.com/project/" + projectId + "/appcheck");
  console.log("Billing budget, alert notification channel এবং quota alerts-এর জন্য DEPLOYMENT.md দেখুন.");
}
