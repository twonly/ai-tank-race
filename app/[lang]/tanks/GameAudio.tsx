"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { GameMixer, silent } from "./gameMixer";

const key = "tokrace.tanks.audio.v1";
type Channel = keyof typeof silent;
const AudioSettings = createContext<{
  mixer: GameMixer;
  prefs: typeof silent;
  toggle: (channel: Channel) => void;
} | null>(null);

export function GameAudioProvider({ children }: { children: ReactNode }) {
  const [mixer] = useState(() => new GameMixer());
  const [prefs, setPrefs] = useState(silent);

  useEffect(() => {
    const visibility = () => mixer.visibility(!document.hidden);
    const hide = () => mixer.visibility(false);
    visibility();
    try {
      const saved = JSON.parse(localStorage.getItem(key) || "{}");
      const current = { music: saved.music === true, shots: saved.shots === true };
      setPrefs(current);
      mixer.preferences(current);
    } catch { /* Private sessions can still use the switches. */ }
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", visibility);
    window.addEventListener("pointerup", mixer.unlock);
    window.addEventListener("keydown", mixer.unlock);
    return () => {
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", visibility);
      window.removeEventListener("pointerup", mixer.unlock);
      window.removeEventListener("keydown", mixer.unlock);
      mixer.dispose();
    };
  }, [mixer]);

  function toggle(channel: Channel) {
    const next = { ...prefs, [channel]: !prefs[channel] };
    mixer.preferences(next);
    setPrefs(next);
    try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* Session only. */ }
  }

  return <AudioSettings.Provider value={{ mixer, prefs, toggle }}>{children}</AudioSettings.Provider>;
}

export function useGameAudio(playing: boolean) {
  const { mixer } = useContext(AudioSettings)!;
  useEffect(() => {
    if (!playing) return;
    mixer.play(true);
    return () => mixer.play(false);
  }, [mixer, playing]);
  return mixer;
}

export function SoundSwitches({ en }: { en: boolean }) {
  const { prefs, toggle } = useContext(AudioSettings)!;
  function control(channel: Channel, name: string, label: string) {
    const on = prefs[channel];
    return (
      <button
        type="button"
        aria-label={name}
        aria-pressed={on}
        title={en ? (on ? "Mute " : "Enable ") + name.toLowerCase() : (on ? "关闭" : "开启") + name}
        onMouseDown={event => event.preventDefault()}
        onClick={() => toggle(channel)}
      >
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          {channel === "music" ? (
            <>
              <path d="M9 18V6l11-2v12" />
              <ellipse cx="6" cy="18" rx="3" ry="2.5" fill="currentColor" />
              <ellipse cx="17" cy="16" rx="3" ry="2.5" fill="currentColor" />
              {!on && <path d="m3 3 18 18" />}
            </>
          ) : (
            <>
              <path d="M3 9h4l5-4v14l-5-4H3z" />
              <path d={on ? "M16 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14" : "m16 10 5 5m0-5-5 5"} />
            </>
          )}
        </svg>
        <span>{label}</span>
      </button>
    );
  }
  return (
    <div className="soundSwitches">
      {control("music", en ? "Background music" : "背景音乐", en ? "Music" : "音乐")}
      {control("shots", en ? "Firing sounds" : "发射音效", en ? "SFX" : "音效")}
    </div>
  );
}
