// T9 + T10: Onboarding — 4 short steps, then save the profile to Supabase.
//
// Flow: photo + name + username -> hobbies -> favourites -> bio + preview -> Finish.
// On Finish: upload the photo to the `avatars` bucket, save the `profiles` row with
// onboarded = true, then go to Discover. guard.js keeps logged-out users out and
// sends users who are already onboarded straight to Discover.

import { supabase } from './supabase.js';
import { requireAuth } from './guard.js';

// Shared hobby names. Discover (T12) and Profile (T16) should use this exact list,
// so "X in common" compares the same spellings.
const HOBBIES = [
  'Coding', 'Gaming', 'Music', 'Movies', 'Anime',
  'Photography', 'Reading', 'Travel', 'Cooking', 'Fitness',
  'Art', 'Sports', 'Dance', 'Writing', 'Fashion',
];

const TOTAL_STEPS = 4;
const MIN_HOBBIES = 3;
const MAX_PHOTO_BYTES = 2 * 1024 * 1024; // 2 MB
const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
const USERNAME_PATTERN = /^[a-z0-9_]{3,20}$/;

const $ = (id) => document.getElementById(id);

const els = {
  form: $('onboarding-form'),
  steps: document.querySelectorAll('.ob-step'),
  stepCount: $('step-count'),
  progress: $('progress'),
  progressFill: $('progress-fill'),
  backBtn: $('back-btn'),
  nextBtn: $('next-btn'),

  avatarBtn: $('avatar-btn'),
  avatarInput: $('avatar-input'),
  avatarImg: $('avatar-img'),
  avatarInitials: $('avatar-initials'),
  fullName: $('full-name'),
  username: $('username'),

  hobbyChips: $('hobby-chips'),
  hobbyCount: $('hobby-count'),

  favMovie: $('fav-movie'),
  favSong: $('fav-song'),

  bio: $('bio'),
  bioCount: $('bio-count'),
  previewAvatar: $('preview-avatar'),
  previewName: $('preview-name'),
  previewUsername: $('preview-username'),
  previewBio: $('preview-bio'),
  previewChips: $('preview-chips'),
};

const state = {
  step: 1,
  user: null,
  hobbies: new Set(),
  photoFile: null,        // new photo picked on this page (uploaded on Finish)
  photoPreviewUrl: null,  // object URL for showing the picked file
  existingAvatarUrl: null // e.g. the Google profile photo saved by the signup trigger
};

// ---------- Helpers ----------

function setError(id, message) {
  const el = $(id);
  if (el) el.textContent = message;
}

function markInvalid(input, invalid) {
  input.classList.toggle('is-invalid', invalid);
  input.setAttribute('aria-invalid', String(invalid));
}

function initials(name) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}

function currentAvatarSrc() {
  return state.photoPreviewUrl || state.existingAvatarUrl || null;
}

// Puts either the photo or the initials inside an avatar circle.
// Uses DOM methods (not innerHTML) so user text can never run as HTML.
function fillAvatar(container, src, name) {
  container.replaceChildren();
  if (src) {
    const img = document.createElement('img');
    img.referrerPolicy = 'no-referrer';
    img.src = src;
    img.alt = '';
    container.appendChild(img);
  } else {
    container.textContent = initials(name);
  }
}

// ---------- Step navigation ----------

function showStep(step) {
  state.step = step;

  els.steps.forEach((section) => {
    section.hidden = Number(section.dataset.step) !== step;
  });

  els.stepCount.textContent = `Step ${step} of ${TOTAL_STEPS}`;
  els.progressFill.style.width = `${(step / TOTAL_STEPS) * 100}%`;
  els.progress.setAttribute('aria-valuenow', String(step));

  els.backBtn.hidden = step === 1;
  els.nextBtn.textContent = step === TOTAL_STEPS ? 'Finish' : 'Next';

  if (step === TOTAL_STEPS) renderPreview();

  // Move focus to the new step's heading for screen readers and keyboard users.
  const title = document.querySelector(`.ob-step[data-step="${step}"] .ob-title`);
  if (title) {
    title.setAttribute('tabindex', '-1');
    title.focus({ preventScroll: true });
  }
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

// ---------- Step 1: photo, name, username ----------

function showAvatar() {
  const src = currentAvatarSrc();
  els.avatarImg.hidden = !src;
  els.avatarInitials.hidden = Boolean(src);
  if (src) els.avatarImg.src = src;
  els.avatarInitials.textContent = initials(els.fullName.value);
}

els.avatarBtn.addEventListener('click', () => els.avatarInput.click());

els.avatarInput.addEventListener('change', () => {
  setError('avatar-error', '');
  const file = els.avatarInput.files[0];
  if (!file) return;

  if (!PHOTO_TYPES.includes(file.type)) {
    setError('avatar-error', 'Please choose a JPG, PNG, WebP or GIF image.');
    els.avatarInput.value = '';
    return;
  }
  if (file.size > MAX_PHOTO_BYTES) {
    setError('avatar-error', 'That photo is over 2 MB. Please pick a smaller one.');
    els.avatarInput.value = '';
    return;
  }

  // Free the previous preview before making a new one.
  if (state.photoPreviewUrl) URL.revokeObjectURL(state.photoPreviewUrl);
  state.photoFile = file;
  state.photoPreviewUrl = URL.createObjectURL(file);
  showAvatar();
});

els.fullName.addEventListener('input', () => {
  markInvalid(els.fullName, false);
  setError('full-name-error', '');
  showAvatar();
});

// Usernames are stored lowercase, so type it that way as you go.
els.username.addEventListener('input', () => {
  const lower = els.username.value.toLowerCase();
  if (lower !== els.username.value) els.username.value = lower;
  markInvalid(els.username, false);
  setError('username-error', '');
});

// Returns true if no other user already has this username.
async function isUsernameFree(username) {
  const { data, error } = await supabase
    .from('profiles')
    .select('id')
    .eq('username', username)
    .neq('id', state.user.id)
    .maybeSingle();

  // If the check itself fails, let the save step decide (it also catches duplicates).
  if (error) {
    console.error('[onboarding] Username check failed:', error.message);
    return true;
  }
  return !data;
}

async function validateStep1() {
  let valid = true;
  const fullName = els.fullName.value.trim();
  const username = els.username.value.trim();

  if (!fullName) {
    markInvalid(els.fullName, true);
    setError('full-name-error', 'Please enter your name.');
    valid = false;
  }

  if (!username) {
    markInvalid(els.username, true);
    setError('username-error', 'Please choose a username.');
    valid = false;
  } else if (!USERNAME_PATTERN.test(username)) {
    markInvalid(els.username, true);
    setError('username-error', 'Use 3–20 lowercase letters, numbers or underscores.');
    valid = false;
  }

  if (!valid) return false;

  if (!(await isUsernameFree(username))) {
    markInvalid(els.username, true);
    setError('username-error', `@${username} is already taken. Try another one.`);
    return false;
  }
  return true;
}

// ---------- Step 2: hobby chips ----------

function renderHobbyChips() {
  HOBBIES.forEach((hobby) => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'chip';
    chip.textContent = hobby;
    chip.dataset.hobby = hobby;
    chip.setAttribute('aria-pressed', 'false');
    els.hobbyChips.appendChild(chip);
  });
}

function updateHobbyChips() {
  els.hobbyChips.querySelectorAll('.chip').forEach((chip) => {
    const selected = state.hobbies.has(chip.dataset.hobby);
    chip.classList.toggle('active', selected);
    chip.setAttribute('aria-pressed', String(selected));
  });
  const count = state.hobbies.size;
  els.hobbyCount.textContent = count >= MIN_HOBBIES
    ? `${count} selected`
    : `${count} selected · pick ${MIN_HOBBIES - count} more`;
}

// One listener on the grid handles every chip (event delegation).
els.hobbyChips.addEventListener('click', (event) => {
  const chip = event.target.closest('.chip');
  if (!chip) return;
  const hobby = chip.dataset.hobby;
  if (state.hobbies.has(hobby)) {
    state.hobbies.delete(hobby);
  } else {
    state.hobbies.add(hobby);
  }
  setError('hobbies-error', '');
  updateHobbyChips();
});

function validateStep2() {
  if (state.hobbies.size < MIN_HOBBIES) {
    setError('hobbies-error', `Please pick at least ${MIN_HOBBIES} hobbies.`);
    return false;
  }
  return true;
}

// ---------- Step 4: bio + live preview ----------

function renderPreview() {
  const name = els.fullName.value.trim() || 'Your name';
  fillAvatar(els.previewAvatar, currentAvatarSrc(), name);
  els.previewName.textContent = name;
  els.previewUsername.textContent = `@${els.username.value.trim() || 'username'}`;
  els.previewBio.textContent = els.bio.value.trim() || 'Your bio will show here.';

  els.previewChips.replaceChildren();
  // Keep chips in the same order as the HOBBIES list.
  HOBBIES.filter((h) => state.hobbies.has(h)).forEach((hobby) => {
    const chip = document.createElement('span');
    chip.className = 'preview-chip';
    chip.textContent = hobby;
    els.previewChips.appendChild(chip);
  });
}

els.bio.addEventListener('input', () => {
  els.bioCount.textContent = String(els.bio.value.length);
  renderPreview();
});

// ---------- Save (T10) ----------

// Uploads the picked photo and returns its public URL.
// Files go in a folder named after the user id, e.g. avatars/<user id>/1734567890.jpg
async function uploadPhoto() {
  const file = state.photoFile;
  const ext = (file.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg';
  const path = `${state.user.id}/${Date.now()}.${ext}`;

  const { error } = await supabase.storage
    .from('avatars')
    .upload(path, file, { contentType: file.type, upsert: false });
  if (error) throw error;

  const { data } = supabase.storage.from('avatars').getPublicUrl(path);
  return data.publicUrl;
}

async function saveProfile() {
  setError('save-error', '');
  els.nextBtn.disabled = true;
  els.backBtn.disabled = true;
  els.nextBtn.textContent = 'Saving…';

  try {
    let avatarUrl = state.existingAvatarUrl;
    if (state.photoFile) {
      try {
        avatarUrl = await uploadPhoto();
      } catch (uploadError) {
        console.error('[onboarding] Photo upload failed:', uploadError);
        throw new Error('Could not upload your photo. Try a different one, or go back and remove it.');
      }
    }

    const profile = {
      id: state.user.id,
      full_name: els.fullName.value.trim(),
      username: els.username.value.trim(),
      avatar_url: avatarUrl || null,
      hobbies: HOBBIES.filter((h) => state.hobbies.has(h)),
      fav_movie: els.favMovie.value.trim() || null,
      fav_song: els.favSong.value.trim() || null,
      bio: els.bio.value.trim() || null,
      onboarded: true,
    };

    // upsert: updates the row the signup trigger created, or creates it if it is missing.
    const { error } = await supabase.from('profiles').upsert(profile, { onConflict: 'id' });

    if (error) {
      // 23505 = unique violation: someone took this username in the meantime.
      if (error.code === '23505') {
        showStep(1);
        markInvalid(els.username, true);
        setError('username-error', `@${profile.username} was just taken. Please choose another one.`);
        return;
      }
      throw error;
    }

    window.location.replace('discover.html');
  } catch (error) {
    console.error('[onboarding] Save failed:', error);
    setError('save-error', error.message || 'Something went wrong while saving. Please try again.');
  } finally {
    els.nextBtn.disabled = false;
    els.backBtn.disabled = false;
    els.nextBtn.textContent = state.step === TOTAL_STEPS ? 'Finish' : 'Next';
  }
}

// ---------- Next / Back ----------

let busy = false;

// The form's submit event fires for the Next button and for Enter in a text field.
els.form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (busy || !state.user) return;
  busy = true;

  try {
    if (state.step === 1) {
      els.nextBtn.disabled = true;
      const ok = await validateStep1();
      els.nextBtn.disabled = false;
      if (ok) showStep(2);
    } else if (state.step === 2) {
      if (validateStep2()) showStep(3);
    } else if (state.step === 3) {
      showStep(4);
    } else {
      await saveProfile();
    }
  } finally {
    busy = false;
  }
});

// Back only changes which step is visible, so everything typed is kept.
els.backBtn.addEventListener('click', () => {
  if (state.step > 1) showStep(state.step - 1);
});

// ---------- Start ----------

async function init() {
  renderHobbyChips();
  updateHobbyChips();
  showStep(1);

  // guard.js redirects logged-out and already-onboarded users; stop if it did.
  const auth = await requireAuth();
  if (!auth?.user || auth.profile?.onboarded) return;
  state.user = auth.user;

  // Pre-fill anything we already know (name and photo from sign-up or Google).
  const { data: profile, error } = await supabase
    .from('profiles')
    .select('full_name, username, avatar_url, hobbies, fav_movie, fav_song, bio')
    .eq('id', state.user.id)
    .maybeSingle();

  if (error) {
    console.error('[onboarding] Could not load profile:', error.message);
  }

  const meta = state.user.user_metadata || {};
  els.fullName.value = profile?.full_name || meta.full_name || meta.name || '';
  els.username.value = profile?.username || '';
  state.existingAvatarUrl = profile?.avatar_url || meta.avatar_url || meta.picture || null;
  (profile?.hobbies || []).filter((h) => HOBBIES.includes(h)).forEach((h) => state.hobbies.add(h));
  els.favMovie.value = profile?.fav_movie || '';
  els.favSong.value = profile?.fav_song || '';
  els.bio.value = profile?.bio || '';
  els.bioCount.textContent = String(els.bio.value.length);

  showAvatar();
  updateHobbyChips();
}

init();
