"use client";

import { useState, useEffect, useCallback } from "react";
import { MyRoles } from "@/features/auth/PortalAccess";
import Link from "next/link";
import { useRouter } from "next/navigation";
import DashboardSidebar from "@/components/DashboardSidebar";
import DashboardHeader from "@/components/DashboardHeader";
import ProfileHeader from "@/features/profile/ProfileHeader";
import CompletionBanner from "@/features/profile/CompletionBanner";
import AboutCard from "@/features/profile/AboutCard";
import ProfileDetailsCards from "@/features/profile/ProfileDetailsCards";
import SkillsCard from "@/features/profile/SkillsCard";
import ProjectsCard from "@/features/profile/ProjectsCard";
import { formatProfileData, getMissingStudentProfileFields } from "@/features/profile/profileUtils.mjs";
import { detectHumanFaceInImage } from "@/features/profile/humanAvatarCheck.mjs";
import { authService, tokenStorage, uploadService } from "@/services/apiClient";

/**
 * StudentProfilePage — Fetches live student profile from MongoDB via API.
 */
export default function StudentProfilePage() {
  const router = useRouter();
  const [data, setData] = useState(null);
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [resumeBusy, setResumeBusy] = useState(false);
  const [isHumanAvatar, setIsHumanAvatar] = useState(false);
  const [pageError, setPageError] = useState("");
  const [errorKind, setErrorKind] = useState(""); // "" | "auth" | "load"

  const loadProfile = useCallback(async () => {
    setPageError("");
    setErrorKind("");
    if (!tokenStorage.getAccessToken()) {
      setUser(null);
      setData(null);
      setErrorKind("auth");
      setPageError("Please sign in to view your profile.");
      return null;
    }
    try {
      const currentUser = await authService.getCurrentUser({ throwOnError: true });
      if (!currentUser) {
        setUser(null);
        setData(null);
        setErrorKind("load");
        setPageError("Your profile could not be loaded right now. Please try again.");
        return null;
      }
      setUser(currentUser);
      setData(formatProfileData(currentUser));
      return currentUser;
    } catch (err) {
      const status = err?.status || err?.data?.statusCode;
      const isAuthError = status === 401 || status === 403;
      const isRateLimited = status === 429;
      setUser(null);
      setData(null);
      setErrorKind(isAuthError ? "auth" : "load");
      if (isAuthError) {
        setPageError("Your session expired. Please sign in again.");
      } else if (isRateLimited) {
        setPageError("Too many requests right now. Please wait a moment and try again.");
      } else {
        setPageError(err?.message || "Your profile could not be loaded right now. Please try again.");
      }
      return null;
    }
  }, []);

  const handleRetryLoad = useCallback(async () => {
    setLoading(true);
    try {
      await loadProfile();
    } finally {
      setLoading(false);
    }
  }, [loadProfile]);

  useEffect(() => {
    let isMounted = true;
    loadProfile().finally(() => {
      if (isMounted) setLoading(false);
    });
    return () => {
      isMounted = false;
    };
  }, [loadProfile]);

  const goToProfileSettings = useCallback(() => {
    setPageError("");
    router.push("/settings");
  }, [router]);

  useEffect(() => {
    let active = true;
    if (!data?.profileIcon) {
      setIsHumanAvatar(false);
      return () => { active = false; };
    }
    detectHumanFaceInImage(data.profileIcon).then(({ isHuman }) => {
      if (active) setIsHumanAvatar(isHuman);
    });
    return () => { active = false; };
  }, [data?.profileIcon]);

  const downloadResume = async () => {
    if (!user?.resumeUrl) {
      setPageError("No resume is available yet. Add one from Edit Profile.");
      return;
    }
    if (/^https?:\/\//i.test(String(user.resumeUrl).trim())) {
      setPageError("");
      window.open(String(user.resumeUrl).trim(), "_blank", "noopener,noreferrer");
      return;
    }
    setResumeBusy(true);
    setPageError("");
    try {
      const blob = await uploadService.downloadResume(user.resumeUrl);
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      const pathname = new URL(user.resumeUrl, window.location.origin).pathname;
      anchor.download = decodeURIComponent(pathname.split("/").pop()) || "resume";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    } catch (error) {
      setPageError(error.message || "Resume download failed. Please try again.");
    } finally {
      setResumeBusy(false);
    }
  };

  const missingFields = user ? getMissingStudentProfileFields(user) : [];

  return (
    <div className="min-h-screen bg-[#F7F9F9] flex">
      {/* ──── Left Sidebar ──── */}
      <DashboardSidebar />

      {/* ──── Main Content Area ──── */}
      <div className="flex-1 md:ml-[220px] ml-0 flex flex-col min-h-screen min-w-0 overflow-x-hidden">
        {/* ──── Top Header Bar ──── */}
        <DashboardHeader />

        {/* ──── Scrollable Content ──── */}
        <main className="flex-1 overflow-y-auto px-4 sm:px-8 py-6">
          <div className="max-w-[900px] mx-auto space-y-5">
            {pageError && data && (
              <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                {pageError}
              </p>
            )}
            {loading ? (
              <div className="space-y-4">
                <div className="h-44 bg-white rounded-2xl animate-pulse border border-gray-100" />
                <div className="h-16 bg-white rounded-2xl animate-pulse border border-gray-100" />
                <div className="h-40 bg-white rounded-2xl animate-pulse border border-gray-100" />
              </div>
            ) : data ? (
              <>
                {/* Profile Identity Card */}
                <ProfileHeader
                  data={data}
                  onEdit={goToProfileSettings}
                  onUploadResume={goToProfileSettings}
                  onDownloadResume={downloadResume}
                  downloadingResume={resumeBusy}
                />

                {/* Profile Completion Progress */}
                <CompletionBanner
                  percentage={data.completionPercentage}
                  missingFields={missingFields}
                  onComplete={goToProfileSettings}
                  verificationStatus={data.studentVerificationStatus}
                  isIdentityVerified={data.isIdentityVerified}
                />
                {!data.isIdentityVerified && (
                  <section className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white rounded-2xl border border-gray-100 shadow-sm px-6 py-4">
                    <div>
                      <p className="text-sm font-bold text-gray-900">Student Identity Verification (Optional)</p>
                      <p className="text-xs text-gray-500 mt-0.5">
                        {!data.profileIcon || !isHumanAvatar
                          ? "Upload a clear human profile picture in Settings to enable profile verification."
                          : Number(data.completionPercentage) < 100
                          ? `Complete 100% of your profile (currently ${data.completionPercentage}%) to enable profile verification.`
                          : "Upload your student ID card (optional) to earn the Verified blue tick on your profile and portfolio."}
                      </p>
                    </div>
                    {data.profileIcon && isHumanAvatar && Number(data.completionPercentage) >= 100 ? (
                      <Link
                        href="/verification"
                        className="inline-flex items-center gap-1.5 rounded-full bg-[#E6F7F3] border border-[#4B9C93]/30 px-4 py-2 text-xs font-bold text-[#0D9488] hover:bg-[#d2f2ea] whitespace-nowrap transition-colors"
                      >
                        Verify profile
                      </Link>
                    ) : (
                      <button
                        type="button"
                        disabled
                        title={!data.profileIcon || !isHumanAvatar ? "Upload a clear human profile picture in Settings first" : "Complete 100% of your profile first"}
                        className="inline-flex items-center gap-1.5 rounded-full bg-gray-100 border border-gray-200 px-4 py-2 text-xs font-bold text-gray-400 cursor-not-allowed whitespace-nowrap"
                      >
                        Verify profile
                      </button>
                    )}
                  </section>
                )}

                {user?.role === "student" && (
                  <section>
                    <MyRoles />
                  </section>
                )}

                {/* About */}
                <AboutCard text={data.aboutText} />

                {/* Additional Settings Profile Details, Certifications & Achievements */}
                <ProfileDetailsCards data={data} />

                {/* Skills */}
                <SkillsCard skills={data.skillsList} />

                {/* Projects */}
                <ProjectsCard projects={data.projectsList} />
              </>
            ) : (
              <div
                role="alert"
                className="bg-white rounded-2xl border border-gray-100 p-10 text-center space-y-3"
              >
                <p className="text-sm font-semibold text-gray-900">
                  {errorKind === "auth" ? "Sign in required" : "Unable to load profile"}
                </p>
                <p className="text-xs text-gray-500 max-w-sm mx-auto">
                  {pageError || "Your profile could not be loaded right now. Please try again."}
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  {errorKind === "auth" ? (
                    <Link
                      href="/login"
                      className="inline-flex items-center px-4 py-2 rounded-xl bg-[#4B9C93] hover:bg-[#3d867e] text-white text-xs font-semibold transition-colors"
                    >
                      Sign In
                    </Link>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={handleRetryLoad}
                        className="inline-flex items-center px-4 py-2 rounded-xl bg-[#4B9C93] hover:bg-[#3d867e] text-white text-xs font-semibold transition-colors cursor-pointer"
                      >
                        Retry
                      </button>
                      <Link
                        href="/login"
                        className="inline-flex items-center px-4 py-2 rounded-xl border border-gray-200 text-gray-700 hover:bg-gray-50 text-xs font-semibold transition-colors"
                      >
                        Sign In
                      </Link>
                    </>
                  )}
                </div>
              </div>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
