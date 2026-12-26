import { useState, type FormEvent } from "react";
import { Check, MapPin, Save, UserRound } from "lucide-react";
import { api } from "../lib/api";
import type { User } from "../lib/types";

const ALLERGEN_OPTIONS = ["dairy", "egg", "gluten", "peanut", "shellfish", "soy", "tree_nut"];
const DIET_LABELS: Record<User["profile"]["diet"], string> = {
  veg: "Vegetarian",
  jain: "Jain",
  eggetarian: "Eggetarian",
  nonveg: "No preference",
};

export function ProfileSettings({
  user,
  token,
  onUpdated,
}: {
  user: User;
  token: string;
  onUpdated: (user: User) => void;
}) {
  const [name, setName] = useState(user.name);
  const [searchCity, setSearchCity] = useState(user.profile.city);
  const [diet, setDiet] = useState(user.profile.diet);
  const [allergens, setAllergens] = useState<string[]>(user.profile.allergens);
  const [budget, setBudget] = useState(user.profile.budget?.toString() ?? "");
  const [label, setLabel] = useState(user.address.label);
  const [street, setStreet] = useState(user.address.street);
  const [deliveryCity, setDeliveryCity] = useState(user.address.city);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function toggleAllergen(value: string) {
    setAllergens((current) => current.includes(value)
      ? current.filter((allergen) => allergen !== value)
      : [...current, value]);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setSaved(false);
    setError(null);
    try {
      const nextBudget = budget.trim() ? Number(budget) : null;
      if (nextBudget !== null && (!Number.isFinite(nextBudget) || nextBudget <= 0)) {
        throw new Error("Enter a positive budget or leave it blank.");
      }
      const result = await api.updateProfile(token, {
        name,
        city: searchCity,
        diet,
        allergens,
        budget: nextBudget,
        address: { label, street, city: deliveryCity },
      });
      onUpdated(result.user);
      setSaved(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to save your profile.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="settings-page">
      <header className="page-heading">
        <span className="eyebrow">A LITTLE MORE YOU</span>
        <h1>Your preferences</h1>
        <p>Genie uses these details to make thoughtful recommendations and keep your orders on track.</p>
      </header>
      <form className="settings-form" onSubmit={submit}>
        <section className="settings-card">
          <div className="settings-card-title"><span><UserRound size={18} /></span><div><h2>Your profile</h2><p>Just the basics, for a more personal experience.</p></div></div>
          <div className="settings-grid">
            <label>Full name<input value={name} onChange={(event) => setName(event.target.value)} required maxLength={120} /></label>
            <label>Email address<input value={user.email} disabled readOnly /></label>
          </div>
        </section>
        <section className="settings-card">
          <div className="settings-card-title"><span><MapPin size={18} /></span><div><h2>Delivery address</h2><p>Your address is used for accurate delivery estimates.</p></div></div>
          <div className="settings-grid">
            <label>Address label<input value={label} onChange={(event) => setLabel(event.target.value)} required maxLength={60} /></label>
            <label>Delivery city<input value={deliveryCity} onChange={(event) => setDeliveryCity(event.target.value)} required maxLength={80} /></label>
            <label className="settings-span">Street address<input value={street} onChange={(event) => setStreet(event.target.value)} required maxLength={200} /></label>
          </div>
          <p className="settings-hint">Delivery coordinates remain managed by your saved address profile.</p>
        </section>
        <section className="settings-card">
          <div className="settings-card-title"><span><span className="settings-leaf">✳</span></span><div><h2>Food and search preferences</h2><p>Restaurant search city is separate from your delivery address. Dietary needs and allergens are respected in recommendations.</p></div></div>
          <div className="settings-grid">
            <label>Restaurant search city<input value={searchCity} onChange={(event) => setSearchCity(event.target.value)} required maxLength={80} /></label>
            <label>Dietary preference
              <select value={diet} onChange={(event) => setDiet(event.target.value as User["profile"]["diet"])}>
                {(Object.keys(DIET_LABELS) as User["profile"]["diet"][]).map((value) => <option key={value} value={value}>{DIET_LABELS[value]}</option>)}
              </select>
            </label>
            <label>Usual food budget <span className="input-suffix"><span>₹</span><input type="number" min="1" step="1" value={budget} onChange={(event) => setBudget(event.target.value)} placeholder="No saved budget" /></span></label>
          </div>
          <fieldset className="allergen-fieldset">
            <legend>Allergens to avoid</legend>
            <div className="allergen-options">
              {ALLERGEN_OPTIONS.map((allergen) => (
                <label className={`allergen-option ${allergens.includes(allergen) ? "checked" : ""}`} key={allergen}>
                  <input type="checkbox" checked={allergens.includes(allergen)} onChange={() => toggleAllergen(allergen)} />
                  <span>{allergen.replaceAll("_", " ")}</span>
                </label>
              ))}
            </div>
          </fieldset>
        </section>
        {error && <p className="inline-error" role="alert">{error}</p>}
        <div className="settings-actions">
          {saved && <span className="saved-message"><Check size={16} /> Preferences saved</span>}
          <button className="primary-button" type="submit" disabled={saving}>{saving ? "Saving…" : <><Save size={16} /> Save preferences</>}</button>
        </div>
      </form>
    </section>
  );
}
