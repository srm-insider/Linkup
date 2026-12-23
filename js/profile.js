
import { supabase } from './supabase.js';
import { requireAuth, cacheOwnProfile } from './guard.js';
import { initNavbar } from '../components/navbar.js';
import { watchIncoming } from './notify.js';
import { initialsAvatarUrl } from './avatar.js';
import { readCache, writeCache } from './cache.js';

// No photo yet: show the person's own initials instead of a generic "US".
const defaultAvatar = name => initialsAvatarUrl(name || 'User');

const HOBBIES = [
  'Coding', 'Gaming', 'Music', 'Movies', 'Anime',
  'Photography', 'Reading', 'Travel', 'Cooking', 'Fitness',
  'Art', 'Sports', 'Dance', 'Writing', 'Fashion'
];

const MAX_PHOTO_BYTES = 2 * 1024 * 1024;

const PHOTO_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif'
];

let currentProfile = null;
let isOwnProfile = false;

const elements = {
  name: document.getElementById('profileName'),
  username: document.getElementById('profileUsername'),
  bio: document.getElementById('profileBio'),
  avatar: document.getElementById('profileAvatar'),
  hobbies: document.getElementById('profileHobbies'),
  movie: document.getElementById('profileMovie'),
  song: document.getElementById('profileSong'),
  editButton: document.getElementById('editProfileBtn'),
  formSection: document.getElementById('editProfileForm'),
  form: document.getElementById('profileForm'),
  cancelButton: document.getElementById('cancelEditBtn'),
  saveButton: document.getElementById('saveProfileBtn'),
  message: document.getElementById('profileMessage'),
  fullName: document.getElementById('fullName'),
  usernameInput: document.getElementById('username'),
  bioInput: document.getElementById('bio'),
  hobbyOptions: document.getElementById('hobbyOptions'),
  movieInput: document.getElementById('favMovie'),
  songInput: document.getElementById('favSong'),
  avatarInput: document.getElementById('avatarFile'),
  card: document.getElementById('profileCard'),
  error: document.getElementById('profileError'),
  retryButton: document.getElementById('profileRetryBtn')
};

document.addEventListener('DOMContentLoaded', loadProfile);

function setLoading(isLoading) {
  elements.card.classList.toggle('is-loading', isLoading);
  elements.card.setAttribute('aria-busy', String(isLoading));
  if (isLoading) elements.error.hidden = true;
}

elements.retryButton.addEventListener('click', loadProfile);

async function loadProfile() {
  setLoading(true);

  try {
    const auth = await requireAuth();
    if (!auth?.user) return;

    // guard.js already has the user's own profile: show the navbar right away.
    initNavbar({
      activePage: 'profile',
      profile: auth.profile || {},
      pendingRequests: Number(sessionStorage.getItem(`linkup:pending:${auth.user.id}`)) || 0
    });

    watchIncoming(auth.user.id);

    const requestedId =
      new URLSearchParams(window.location.search).get('id');

    const profileId = requestedId || auth.user.id;
    isOwnProfile = profileId === auth.user.id;

    // Show the profile as it looked last time while the fresh copy loads.
    const saved = readCache(auth.user.id, `profile:${profileId}`);
    if (saved) {
      currentProfile = saved;
      displayProfile(saved);
      setLoading(false);
      elements.editButton.hidden = !isOwnProfile;
    }

    const { data: profile, error } = await supabase
      .from('profiles')
      .select(
        'id, username, full_name, avatar_url, bio, hobbies, fav_movie, fav_song, onboarded'
      )
      .eq('id', profileId)
      .maybeSingle();

    if (error) throw error;

    if (!profile) {
      setLoading(false);
      elements.name.textContent = 'Profile not found';
      elements.username.textContent = '';
      elements.bio.textContent = 'This profile could not be found.';
      elements.editButton.hidden = true;
      return;
    }

    currentProfile = profile;
    displayProfile(profile);
    setLoading(false);
    writeCache(auth.user.id, `profile:${profileId}`, profile);
    elements.editButton.hidden = !isOwnProfile;

    buildHobbyOptions();
  } catch (error) {
    console.error('Error loading profile:', error);
    setLoading(false);
    elements.card.classList.add('has-error');
    elements.error.hidden = false;
  }
}

function displayProfile(profile) {
  elements.name.textContent = profile.full_name || 'User';
  elements.username.textContent = `@${profile.username || 'user'}`;
  elements.bio.textContent = profile.bio || 'No bio added yet.';

  elements.card.classList.remove('has-error');
  elements.avatar.alt = `${profile.full_name || 'User'}'s profile picture`;
  elements.avatar.src = profile.avatar_url || defaultAvatar(profile.full_name);
  elements.avatar.onerror = () => {
    elements.avatar.onerror = null;
    elements.avatar.src = defaultAvatar(profile.full_name);
  };

  elements.movie.textContent = profile.fav_movie || 'Not added yet';
  elements.song.textContent = profile.fav_song || 'Not added yet';

  displayHobbies(profile.hobbies || []);
}

function displayHobbies(hobbies) {
  elements.hobbies.replaceChildren();

  const validHobbies = Array.isArray(hobbies)
    ? hobbies.filter(hobby => HOBBIES.includes(hobby))
    : [];

  if (validHobbies.length === 0) {
    elements.hobbies.textContent = 'No interests added yet.';
    return;
  }

  validHobbies.forEach(hobby => {
    const chip = document.createElement('span');
    chip.className = 'hobby-chip';
    chip.textContent = hobby;
    elements.hobbies.appendChild(chip);
  });
}

function buildHobbyOptions(selectedHobbies = []) {
  elements.hobbyOptions.replaceChildren();

  HOBBIES.forEach(hobby => {
    const label = document.createElement('label');
    label.className = 'hobby-option';

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.name = 'hobbies';
    checkbox.value = hobby;
    checkbox.checked = selectedHobbies.includes(hobby);

    const text = document.createElement('span');
    text.textContent = hobby;

    label.append(checkbox, text);
    elements.hobbyOptions.appendChild(label);
  });
}

function getSelectedHobbies() {
  return Array.from(
    elements.hobbyOptions.querySelectorAll(
      'input[name="hobbies"]:checked'
    )
  ).map(checkbox => checkbox.value);
}

function showMessage(message, type = 'success') {
  elements.message.textContent = message;
  elements.message.className = `profile-message ${type}`;
}

function clearMessage() {
  elements.message.textContent = '';
  elements.message.className = 'profile-message';
}

elements.editButton.addEventListener('click', () => {
  if (!currentProfile || !isOwnProfile) return;

  elements.fullName.value = currentProfile.full_name || '';
  elements.usernameInput.value = currentProfile.username || '';
  elements.bioInput.value = currentProfile.bio || '';
  elements.movieInput.value = currentProfile.fav_movie || '';
  elements.songInput.value = currentProfile.fav_song || '';

  buildHobbyOptions(
    Array.isArray(currentProfile.hobbies)
      ? currentProfile.hobbies
      : []
  );

  elements.avatarInput.value = '';
  elements.formSection.hidden = false;
  clearMessage();

  elements.formSection.scrollIntoView({ behavior: 'smooth' });
});

elements.cancelButton.addEventListener('click', () => {
  elements.form.reset();
  elements.formSection.hidden = true;
  clearMessage();
});

async function uploadPhoto(file, userId) {
  if (!PHOTO_TYPES.includes(file.type)) {
    throw new Error('Choose a JPEG, PNG, WebP or GIF image.');
  }

  if (file.size > MAX_PHOTO_BYTES) {
    throw new Error('Photo size must not exceed 2 MB.');
  }

  const extensions = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/gif': 'gif'
  };

  const extension = extensions[file.type];
  const path = `${userId}/${Date.now()}.${extension}`;

  const { error } = await supabase.storage
    .from('avatars')
    .upload(path, file, {
      contentType: file.type,
      upsert: false
    });

  if (error) throw error;

  const { data } = supabase.storage
    .from('avatars')
    .getPublicUrl(path);

  return data.publicUrl;
}

elements.form.addEventListener('submit', async event => {
  event.preventDefault();

  if (!currentProfile || !isOwnProfile) return;

  clearMessage();

  const fullName = elements.fullName.value.trim();
  const username = elements.usernameInput.value.trim().toLowerCase();
  const bio = elements.bioInput.value.trim();
  const hobbies = getSelectedHobbies();
  const favMovie = elements.movieInput.value.trim();
  const favSong = elements.songInput.value.trim();
  const photoFile = elements.avatarInput.files[0];

  if (!fullName || !username) {
    showMessage('Full name and username are required.', 'error');
    return;
  }

  if (!/^[a-z0-9_]{3,20}$/.test(username)) {
    showMessage(
      'Username must be 3–20 characters and contain only lowercase letters, numbers and underscores.',
      'error'
    );
    return;
  }

  if (hobbies.length < 3) {
    showMessage('Please select at least 3 interests.', 'error');
    return;
  }

  if (photoFile) {
    if (!PHOTO_TYPES.includes(photoFile.type)) {
      showMessage('Choose a JPEG, PNG, WebP or GIF image.', 'error');
      return;
    }

    if (photoFile.size > MAX_PHOTO_BYTES) {
      showMessage('Photo size must not exceed 2 MB.', 'error');
      return;
    }
  }

  const updatedProfile = {
    full_name: fullName,
    username,
    bio,
    hobbies,
    fav_movie: favMovie,
    fav_song: favSong
  };

  elements.saveButton.disabled = true;
  elements.saveButton.textContent = 'Saving...';

  try {
    if (photoFile) {
      showMessage('Uploading your profile photo...', 'info');

      updatedProfile.avatar_url = await uploadPhoto(
        photoFile,
        currentProfile.id
      );
    }

    const { data, error } = await supabase
      .from('profiles')
      .update(updatedProfile)
      .eq('id', currentProfile.id)
      .select(
        'id, username, full_name, avatar_url, bio, hobbies, fav_movie, fav_song, onboarded'
      )
      .single();

    if (error) {
      if (error.code === '23505') {
        throw new Error('This username is already taken.');
      }
      throw error;
    }

    currentProfile = data;
    displayProfile(currentProfile);

    // Keep the cached copy in step so other pages show the new name and photo.
    cacheOwnProfile({
      id: data.id,
      onboarded: data.onboarded,
      username: data.username,
      full_name: data.full_name,
      avatar_url: data.avatar_url
    });

    initNavbar({
      activePage: 'profile',
      profile: currentProfile,
      pendingRequests: Number(sessionStorage.getItem(`linkup:pending:${data.id}`)) || 0
    });

    elements.formSection.hidden = true;
    elements.form.reset();
    showMessage('Profile updated successfully!');
  } catch (error) {
    console.error('Profile update failed:', error);
    showMessage(
      error.message || 'Unable to update your profile. Please try again.',
      'error'
    );
  } finally {
    elements.saveButton.disabled = false;
    elements.saveButton.textContent = 'Save Changes';
  }
});
