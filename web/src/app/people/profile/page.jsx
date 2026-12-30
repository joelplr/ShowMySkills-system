"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, BadgeCheck, Share2, Check, Star, UserX, Users } from "lucide-react";
import Link from "next/link";
import DashboardHeader from "@/components/DashboardHeader";
import DashboardSidebar from "@/components/DashboardSidebar";
import AboutCard from "@/features/profile/AboutCard";
import ProfileDetailsCards from "@/features/profile/ProfileDetailsCards";
import SkillsCard from "@/features/profile/SkillsCard";
import ProjectsCard from "@/features/profile/ProjectsCard";
import StudentRoleTag from "@/components/StudentRoleTag";
import GuestLoginModal from "@/features/people/GuestLoginModal";
import { formatProfileData, sharePortfolio } from "@/features/profile/profileUtils.mjs";
import { bookmarkService, peopleService, tokenStorage } from "@/services/apiClient";
import { useAuth } from "@/hooks/useAuth";
import { formatStarCount } from "@/utils/formatStarCount.mjs";

function PublicPortfolio() {
  const router = useRouter();
  const queryId = useSearchParams().get("id");
  const [pathHandle, setPathHandle] = useState("");
  const [result, setResult] = useState(null);
  const [copied, setCopied] = useState(false);
  const [isStarred, setIsStarred] = useState(false);
  const [starCount, setStarCount] = useState(0);
  const [starBusy, setStarBusy] = useState(false);
  const [guestModal, setGuestModal] = useState(null);
  const { user: currentUser, hasSession } = useAuth();
  const currentUserId = String(currentUser?._id || currentUser?.id || "");

  useEffect(() => {
    if (typeof window === "undefined") return;
    const pathname = window.location.pathname || "";
    if (pathname.startsWith("/@") && pathname.length > 2) {
      const slug = decodeURIComponent(pathname.slice(2).split("/")[0] || "").trim();
      if (slug) setPathHandle(`@${slug}`);
    }
  }, []);

  const id = queryId || pathHandle;

  useEffect(() => {
    if (!id) return;
    let active = true;
    peopleService.getById(encodeURIComponent(id)).then((profile) => {
      if (!active) return;
      const formatted = formatProfileData(profile);
      setResult({ id, profile: formatted });
      setStarCount(Number(formatted?.starCount ?? 0));
      if (typeof window !== "undefined" && profile?.username && !window.location.pathname.startsWith("/@")) {
        window.history.replaceState(null, "", `/@${encodeURIComponent(profile.username)}`);
      }
    }).catch(() => {
      if (active) setResult({ id, profile: null });
    });
    return () => { active = false; };
  }, [id]);

  const profile = id && result?.id === id ? result.profile : null;
  const targetId = String(profile?.id || "");
  const isOwnProfile = Boolean(currentUserId && targetId && currentUserId === targetId);

  useEffect(() => {
    if (!targetId || !hasSession || !tokenStorage.getAccessToken()) return;
    let active = true;
    bookmarkService
      .getMyBookmarks("candidate")
      .then((bookmarks) => {
        if (!active || !Array.isArray(bookmarks)) return;
        const starred = bookmarks.some(
          (b) => String(b.candidate?._id || b.candidate?.id || b.candidate || b.targetId || "") === targetId
        );
        setIsStarred(starred);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [targetId, hasSession]);

  const handleToggleStar = async () => {
    if (!profile || isOwnProfile || starBusy) return;
    if (!hasSession || !tokenStorage.getAccessToken()) {
      const currentPath =
        typeof window !== "undefined" ? `${window.location.pathname}${window.location.search}` : "/people";
      setGuestModal({
        title: `Star ${profile.name}'s portfolio`,
        message: `Log in or create a free ShowMySkills account to star ${profile.name}'s profile.`,
        loginPath: `/login?redirect=${encodeURIComponent(currentPath)}`,
      });
      return;
    }

    const wasStarred = isStarred;
    const delta = wasStarred ? -1 : 1;
    setIsStarred(!wasStarred);
    setStarCount((prev) => Math.max(0, prev + delta));
    setStarBusy(true);
    try {
      const res = await bookmarkService.toggleCandidate(targetId);
      if (typeof res?.saved === "boolean") {
        setIsStarred(res.saved);
      }
    } catch {
      setIsStarred(wasStarred);
      setStarCount((prev) => Math.max(0, prev - delta));
    } finally {
      setStarBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F7F9F9]">
      <DashboardSidebar />
      <main className="md:ml-[220px]">
        <DashboardHeader title="Portfolio" subtitle={null} />
        <div className="mx-auto max-w-[900px] space-y-4 sm:space-y-5 p-4 sm:p-6">
          <button
            type="button"
            onClick={() => {
              if (typeof window !== "undefined" && window.history.length > 1) {
                router.back();
              } else {
                router.push("/student/people");
              }
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3.5 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50 shadow-2xs transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back</span>
          </button>
          {profile ? (
            <>
              <section className="bg-white rounded-2xl border border-gray-100 p-4 sm:p-6">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex items-start gap-3 sm:gap-4 min-w-0">
                    <div className="flex flex-col items-center gap-2 shrink-0">
                      {profile.profileIcon && (
                        <img src={profile.profileIcon} alt={profile.name || ""} className="w-14 h-14 sm:w-16 sm:h-16 rounded-xl object-cover shrink-0 border border-gray-100" />
                      )}
                      <span
                        title="Total stars"
                        className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-[#CCFBF1] text-[#0D9488] text-xs font-bold shrink-0"
                      >
                        <Star className="w-3.5 h-3.5 fill-[#5CA59D] text-[#5CA59D]" />
                        <span className="tabular-nums">{formatStarCount(starCount)}</span>
                      </span>
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h2 className="text-lg sm:text-xl font-bold text-gray-900 break-words">{profile.name}</h2>
                        {profile.isIdentityVerified && (
                          <BadgeCheck
                            size={20}
                            className="text-blue-600 shrink-0"
                            aria-label="Verified"
                            title="Verified"
                          />
                        )}
                        <StudentRoleTag tag={profile.role} size="sm" />
                      </div>
                      {profile.headline && <p className="text-xs sm:text-sm text-gray-600 mt-0.5 break-words">{profile.headline}</p>}
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-gray-500 mt-1.5">
                        {profile.college && <span>{profile.college}</span>}
                        {profile.location && <span>• {profile.location}</span>}
                      </div>
                    </div>
                  </div>
                  <div className="flex w-full sm:w-auto flex-wrap items-center justify-between sm:justify-end gap-2 shrink-0 sm:self-start pt-2 sm:pt-0 border-t border-gray-100 sm:border-t-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      {profile.resumeUrl && (
                        <a
                          href={profile.resumeUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-xl bg-[#4B9C93] hover:bg-[#3d867e] text-white text-xs font-bold shadow-xs transition-colors shrink-0"
                        >
                          View Resume
                        </a>
                      )}
                      <button
                        type="button"
                        aria-label="Share Portfolio"
                        title={copied ? "Link Copied!" : "Share Portfolio"}
                        onClick={async () => {
                          const res = await sharePortfolio({
                            username: profile.username,
                            id: profile.id || id,
                            name: profile.name,
                          });
                          if (res?.shared && res.method === "clipboard") {
                            setCopied(true);
                            setTimeout(() => setCopied(false), 2500);
                          }
                        }}
                        className="inline-flex items-center justify-center p-2 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-gray-900 shadow-xs transition-colors cursor-pointer shrink-0"
                      >
                        {copied ? <Check className="w-4 h-4 text-gray-900" /> : <Share2 className="w-4 h-4 text-gray-900" />}
                      </button>
                    </div>
                    {!isOwnProfile && (
                      <button
                        type="button"
                        onClick={handleToggleStar}
                        disabled={starBusy}
                        aria-label={isStarred ? "Remove star" : "Give star to profile"}
                        title={isStarred ? "Starred — click to remove" : "Give a star"}
                        className={`inline-flex items-center justify-center w-9 h-9 rounded-full border transition-all cursor-pointer shrink-0 ${
                          isStarred
                            ? "border-[#14B8A6] bg-[#14B8A6] text-white shadow-xs"
                            : "border-[#14B8A6] bg-white hover:bg-[#F0FDFA] text-slate-600"
                        }`}
                      >
                        <Star
                          className={`w-4 h-4 ${
                            isStarred ? "fill-white text-white" : "text-slate-600"
                          }`}
                        />
                      </button>
                    )}
                  </div>
                </div>
              </section>
              <AboutCard text={profile.aboutText} />
              <ProfileDetailsCards data={profile} showHeadline={false} />
              <SkillsCard skills={profile.skillsList} />
              <ProjectsCard projects={profile.projectsList} />
            </>
          ) : id && result?.id !== id ? (
            <div role="status" className="space-y-4">
              <div className="bg-white rounded-2xl border border-gray-100 p-6 animate-pulse flex items-center gap-4">
                <div className="w-16 h-16 rounded-xl bg-slate-200 shrink-0" />
                <div className="flex-1 space-y-2.5">
                  <div className="h-5 w-44 bg-slate-200 rounded" />
                  <div className="h-3.5 w-64 bg-slate-100 rounded" />
                  <div className="h-3 w-40 bg-slate-100 rounded" />
                </div>
              </div>
              <div className="bg-white rounded-2xl border border-gray-100 p-6 animate-pulse space-y-2.5">
                <div className="h-4 w-24 bg-slate-200 rounded" />
                <div className="h-3.5 w-full bg-slate-100 rounded" />
                <div className="h-3.5 w-4/5 bg-slate-100 rounded" />
              </div>
              <span className="sr-only">Loading portfolio…</span>
            </div>
          ) : (
            <section
              role="status"
              className="bg-white rounded-2xl border border-gray-100 shadow-xs p-8 sm:p-12 text-center flex flex-col items-center max-w-lg mx-auto my-6"
            >
              <div className="w-16 h-16 rounded-2xl bg-[#E6F7F3] border border-[#4B9C93]/20 text-[#0D9488] flex items-center justify-center mb-4">
                <UserX className="w-8 h-8" strokeWidth={1.75} />
              </div>
              <h2 className="text-lg sm:text-xl font-bold text-gray-900">
                Portfolio Unavailable
              </h2>
              <p className="text-xs sm:text-sm text-gray-500 mt-1.5 max-w-sm leading-relaxed">
                This public portfolio is currently private, incomplete, or could not be found.
              </p>
              <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                <Link
                  href="/people"
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#4B9C93] hover:bg-[#3d867e] text-white text-xs sm:text-sm font-bold shadow-xs transition-colors"
                >
                  <Users className="w-4 h-4" />
                  <span>Explore People</span>
                </Link>
                <button
                  type="button"
                  onClick={() => {
                    if (typeof window !== "undefined" && window.history.length > 1) {
                      router.back();
                    } else {
                      router.push("/people");
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-full border border-gray-200 bg-white hover:bg-gray-50 text-gray-700 text-xs sm:text-sm font-semibold transition-colors cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" />
                  <span>Go Back</span>
                </button>
              </div>
            </section>
          )}
        </div>
      </main>
      <GuestLoginModal modalContent={guestModal} onClose={() => setGuestModal(null)} />
    </div>
  );
}

export default function PublicPortfolioPage() {
  return <Suspense fallback={null}><PublicPortfolio /></Suspense>;
}
