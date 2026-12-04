import { countdownLabel, endsAtLabel } from "./offers";

// Small display pieces for limited-time offers. Colours and sizes follow the app's existing tags and notes.

// Venue card: "20% OFF · ends in 1h 59m"
export function OfferTag({ percent, endsAtMs, nowMs }) {
  const left = countdownLabel(endsAtMs, nowMs);
  if (!left) return null;
  return (
    <span
      className="inline-block text-[10px] font-semibold text-[#170D0B] bg-amber rounded px-2 py-0.5 leading-tight"
      data-testid="offer-tag"
    >
      {percent}% OFF · {left}
    </span>
  );
}

// Package card / package pricing: "Limited-time offer · ends in 1h 59m" and the end time in India time.
export function OfferNote({ offer, nowMs, className = "" }) {
  if (!offer) return null;
  const left = countdownLabel(offer.endsAtMs, nowMs);
  if (!left) return null;
  return (
    <span className={`block text-xs text-emerald-500 font-semibold ${className}`} data-testid="offer-note">
      Limited-time offer · {left}
      <span className="block font-normal text-haze/80">{endsAtLabel(offer.endsAtMs, nowMs)}</span>
    </span>
  );
}
