const pendingForms = new Set();
window.hasPendingWorkspaceForms = () => pendingForms.size > 0;
const connectionNotice = document.querySelector('#workspace-connection');

document.addEventListener('input', ({ target }) => {
  if (target.form && target.type !== 'search') pendingForms.add(target.form);
});
document.addEventListener('submit', ({ target }) => pendingForms.add(target), true);
document.addEventListener('reset', ({ target }) => pendingForms.delete(target));

window.updateWorkspaceConnection = (online) => {
  connectionNotice.textContent = online
    ? 'Connexion rétablie. Terminez vos saisies pour reprendre automatiquement.'
    : 'Mode hors connexion';
  return {
    pending: pendingForms.size > 0,
    staffResource: staffWorkspaceResources.has(workspaceView) ? workspaceView : undefined,
    calendarDate: workspaceView === 'calendar' ? calendarDateFilter.value : undefined,
    calendarView: workspaceView === 'calendar' ? calendarViewFilter.value : undefined,
    messageThread: workspaceView === 'messages' ? activeMessageThread : undefined,
    patientId: workspaceView === 'patients' && !localPatientRecord.hidden ? selectedPatientId : undefined,
  };
};

const status = document.querySelector('#status');
const form = document.querySelector('#task-form');
const taskList = document.querySelector('#task-list');
const retry = document.querySelector('#sync');
const input = document.querySelector('#task-title');
const workspaceNav = document.querySelector('#workspace-nav');
const workspaceTitle = document.querySelector('#workspace-title');
const workspaceSummary = document.querySelector('#workspace-summary');
const workspacePanes = [...document.querySelectorAll('[data-pane]')];
const staffWorkspaceResources = new Set(['messages', 'calendar', 'tasks']);
let workspaceView = 'home';
let lastWorkspace = '';

function workspaceEntries(state) {
  const entries = [{ id: 'home', title: 'Espace hors ligne' }];
  if (state.patientsEnabled || state.registrationEnabled || state.registrations?.length || state.registrationReceipts?.length) {
    entries.push({ id: 'patients', title: 'Patients' });
  }
  if (state.nursingEnabled) entries.push({ id: 'nursing', title: 'Soins infirmiers' });
  if (state.bookingEnabled || state.bookings?.length || state.bookingReceipts?.length) {
    entries.push({ id: 'appointments', title: 'Rendez-vous' });
  }
  if (state.serviceRequestsEnabled || state.serviceRequests?.length || state.serviceRequestReceipts?.length) {
    entries.push({ id: 'services', title: 'Demandes à la caisse' });
  }
  if (state.consultationQueueAvailable) entries.push({ id: 'consultations', title: 'Consultations' });
  if (state.cashierAvailable) entries.push({ id: 'cashier', title: 'Ma caisse' });
  if (state.tasksEnabled) entries.push({ id: 'tasks', title: 'Tâches' });
  if (state.calendarEnabled) entries.push({ id: 'calendar', title: 'Calendrier' });
  if (state.messagesEnabled || state.channelsEnabled) entries.push({ id: 'messages', title: 'Messagerie' });
  if (state.alertsEnabled) entries.push({ id: 'alerts', title: 'Notifications' });
  if (state.tables?.length || state.stockAvailable || state.bloodRequestsAvailable || state.pacsSignaturesAvailable) entries.push({ id: 'tables', title: state.bloodRequestsAvailable ? 'Banque de sang et listes' : state.pacsSignaturesAvailable ? 'Imagerie et listes' : state.stockAvailable ? 'Stocks et listes' : 'Listes téléchargées' });
  if (state.drafts?.length) entries.push({ id: 'drafts', title: 'Brouillons' });
  return entries;
}

function showWorkspaceView(entry, focus = false) {
  workspaceView = entry.id;
  workspaceTitle.textContent = entry.title;
  for (const pane of workspacePanes) pane.classList.toggle('inactive-pane', pane.dataset.pane !== entry.id);
  for (const button of workspaceNav.querySelectorAll('button')) {
    if (button.dataset.view === entry.id) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  if (focus) workspaceTitle.focus({ preventScroll: true });
}

window.restoreStaffWorkspace = async (resource, thread, position) => {
  if (!staffWorkspaceResources.has(resource)) return false;
  const state = await window.doclynOffline.read();
  const entry = workspaceEntries(state).find(({ id }) => id === resource);
  if (!entry) return false;
  render(state);
  showWorkspaceView(entry, true);
  if (resource === 'messages') restoreMessageThread(thread);
  if (resource === 'calendar' && position) {
    calendarDateFilter.value = position.date;
    calendarViewFilter.value = position.view;
    renderCalendar(state);
  }
  return true;
};

function renderWorkspaceNavigation(state) {
  const entries = workspaceEntries(state);
  const pending = [
    state.pending, state.pendingNotes, state.pendingMessages, state.registrations, state.bookings, state.serviceRequests,
  ].reduce((count, rows) => count + (rows?.length ?? 0), 0)
    + (state.pendingCashPaymentCount ?? 0) + (state.pendingConsultationCount ?? 0)
    + (state.tasks?.filter(({ completion }) => completion).length ?? 0) + (state.missingTaskCompletions?.length ?? 0)
    + (state.alerts?.rows.filter(({ localRead }) => localRead).length ?? 0)
    + (state.calendar?.rows.filter(({ kind, status }) => kind === 'calendar' && ['pending', 'failed'].includes(status)).length ?? 0);
  workspaceSummary.textContent = !state.available ? 'Les données autorisées seront préparées automatiquement après la connexion à votre compte.'
    : pending === 1 ? 'Un élément reste à transmettre ou à vérifier sur ce poste.'
      : pending ? `${pending} éléments restent à transmettre ou à vérifier sur ce poste.`
        : 'Aucun élément en attente sur ce poste.';

  const signature = JSON.stringify(entries);
  if (signature === lastWorkspace) return;
  lastWorkspace = signature;
  workspaceNav.replaceChildren();
  for (const entry of entries) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.view = entry.id;
    button.textContent = entry.title;
    button.addEventListener('click', () => {
      showWorkspaceView(entry, true);
      if (entry.id === 'consultations') {
        const feedback = document.querySelector('#consultations-workspace-status');
        feedback.textContent = 'Ouverture de la file locale…';
        void window.doclynOffline.openConsultations().then((opened) => {
          if (!opened) feedback.textContent = 'La file des consultations est indisponible sur ce poste.';
        }).catch(() => { feedback.textContent = 'Impossible d’ouvrir la file locale.'; });
      }
      if (entry.id === 'cashier') {
        const feedback = document.querySelector('#cashier-workspace-status');
        feedback.textContent = 'Ouverture de la caisse locale…';
        void window.doclynOffline.openCashier().then((opened) => {
          if (!opened) feedback.textContent = 'La caisse locale est indisponible sur ce poste.';
        }).catch(() => { feedback.textContent = 'Impossible d’ouvrir la caisse locale.'; });
      }
      if (entry.id === 'tables') void window.doclynOffline.openLists?.().catch(() => {});
      if (entry.id === 'patients') void window.doclynOffline.openPatients?.().catch(() => {});
    });
    workspaceNav.append(button);
  }
  showWorkspaceView(entries.find(({ id }) => id === workspaceView) ?? entries[0]);
}

const registrationSection = document.querySelector('#offline-registrations');
const registrationList = document.querySelector('#registrations-list');
const registrationAccessStatus = document.querySelector('#registration-access-status');
const registrationStatus = document.querySelector('#registrations-status');
const registrationEntry = document.querySelector('#registration-entry');
const registrationForm = document.querySelector('#registration-form');
const registrationHeading = document.querySelector('#registration-heading');
const registrationAdditional = document.querySelector('#registration-additional');
const resumeRegistration = document.querySelector('#resume-registration');
const resetRegistration = document.querySelector('#reset-registration');
const registrationGroups = ['address', 'emergencyContact'];
let registrationDraft = null;
let canRegisterFromWorkspace = false;
let openRegistrationOnRead = false;
window.openLocalRegistration = () => {
  openRegistrationOnRead = true;
  showPreparedRegistration();
};

function showPreparedRegistration() {
  if (!openRegistrationOnRead || !canRegisterFromWorkspace) return;
  openRegistrationOnRead = false;
  closeLocalPatient();
  showWorkspaceView({ id: 'patients', title: 'Patients' });
  registrationEntry.open = true;
  registrationHeading.scrollIntoView({ block: 'nearest' });
}
let lastRegistrations = '';

function resetRegistrationForm() {
  registrationDraft = null;
  registrationForm.reset();
  for (const option of registrationForm.querySelectorAll('option[data-restored]')) option.remove();
  registrationAdditional.open = false;
  registrationHeading.textContent = 'Nouveau patient';
  resetRegistration.hidden = true;
}

function registrationGroup(fields, key) {
  try {
    const value = JSON.parse(fields?.[key] ?? '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

async function loadRegistrationDraft() {
  const draft = await window.doclynOffline.readRegistrationDraft();
  if (!draft) throw new Error('Aucun brouillon patient à reprendre.');
  resetRegistrationForm();
  registrationDraft = draft;
  registrationHeading.textContent = 'Corriger la fiche patient';
  resetRegistration.hidden = false;
  const groups = Object.fromEntries(registrationGroups.map((key) => [key, registrationGroup(draft.fields, key)]));
  for (const element of registrationForm.querySelectorAll('input[name], select[name]')) {
    const [group, field] = element.name.split('.');
    const value = field ? groups[group]?.[field] : draft.fields[group];
    if (typeof value !== 'string') continue;
    if (element instanceof HTMLSelectElement && value && !Array.from(element.options).some((option) => option.value === value)) {
      const option = new Option(value, value);
      option.dataset.restored = '';
      element.add(option);
    }
    element.value = value;
  }
  registrationEntry.open = true;
  registrationAdditional.open = registrationGroups.some((key) => Object.keys(groups[key]).length > 0);
  registrationForm.elements.namedItem('firstName').focus();
  registrationStatus.textContent = 'Corrigez la fiche, puis remettez-la en attente de synchronisation.';
}

resetRegistration.addEventListener('click', () => {
  resetRegistrationForm();
  registrationStatus.textContent = 'Le brouillon reste disponible sur ce poste.';
});

resumeRegistration.addEventListener('click', async () => {
  resumeRegistration.disabled = true;
  try {
    await loadRegistrationDraft();
  } catch {
    registrationStatus.textContent = 'Impossible de reprendre le brouillon patient.';
  } finally {
    resumeRegistration.disabled = false;
  }
});

function renderRegistrations(state) {
  const pending = state.registrations ?? [];
  const received = state.registrationReceipts ?? [];
  registrationSection.hidden = !state.registrationEnabled && pending.length + received.length === 0;
  canRegisterFromWorkspace = Boolean(state.canRegisterPatient);
  registrationEntry.hidden = !canRegisterFromWorkspace;
  showPreparedRegistration();
  resumeRegistration.hidden = !canRegisterFromWorkspace || !state.drafts?.some(({ key }) => key === 'patients:patients');
  if (registrationEntry.hidden) {
    registrationEntry.open = false;
    resetRegistrationForm();
  }
  registrationAccessStatus.textContent = state.registrationEnabled && !state.canRegisterPatient
    ? 'Reconnectez-vous pour renouveler le droit d’enregistrer des patients.' : '';
  const signature = JSON.stringify([pending, received]);
  if (signature === lastRegistrations) return;
  lastRegistrations = signature;
  registrationList.replaceChildren();

  for (const row of [...pending, ...received]) {
    const item = document.createElement('li');
    const name = document.createElement('span');
    name.textContent = row.name;
    const status = document.createElement('small');
    status.textContent = row.medicalRecordNumber ?? (row.status === 'failed' ? row.reviewReason ?? 'À vérifier' : 'À transmettre');
    item.append(name, status);
    if (row.status === 'failed') {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = 'Reprendre en brouillon';
      button.addEventListener('click', async () => {
        button.disabled = true;
        try {
          render(await window.doclynOffline.recoverRegistration(row.id));
          if (canRegisterFromWorkspace && !registrationEntry.open) await loadRegistrationDraft();
          else if (canRegisterFromWorkspace) registrationStatus.textContent = 'Le brouillon est prêt. Cliquez sur « Reprendre le brouillon patient » pour l’ouvrir.';
          else registrationStatus.textContent = 'Ouvrez le formulaire Patients puis cliquez sur « Reprendre le brouillon ».';
        } catch {
          registrationStatus.textContent = 'Impossible de reprendre cette fiche. Vérifiez les brouillons déjà enregistrés.';
        } finally {
          button.disabled = false;
        }
      });
      item.append(button);
    }
    registrationList.append(item);
  }
}

registrationForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const submit = registrationForm.querySelector('button');
  submit.disabled = true;
  try {
    const patient = {};
    const groups = Object.fromEntries(registrationGroups.map((key) => [key, registrationGroup(registrationDraft?.fields, key)]));
    for (const [name, raw] of new FormData(registrationForm)) {
      const [group, field] = name.split('.');
      const value = raw.trim();
      if (!field) {
        if (value) patient[name] = value;
      } else if (value) {
        groups[group][field] = value;
      } else {
        delete groups[group][field];
      }
    }
    for (const key of registrationGroups) if (Object.keys(groups[key]).length) patient[key] = groups[key];
    const state = await window.doclynOffline.registerPatient(patient, registrationDraft?.id);
    resetRegistrationForm();
    registrationEntry.open = false;
    render(state);
    registrationStatus.textContent = 'Fiche enregistrée sur ce poste. Le numéro officiel sera attribué à la reconnexion.';
  } catch (failure) {
    const message = failure instanceof Error ? failure.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : '';
    registrationStatus.textContent = message || 'Impossible d’enregistrer la fiche sur ce poste.';
  } finally {
    submit.disabled = false;
  }
});

const serviceSection = document.querySelector('#offline-service-requests');
const serviceStatus = document.querySelector('#service-requests-status');
const serviceOptionsStatus = document.querySelector('#service-options-status');
const serviceEntry = document.querySelector('#service-request-entry');
const serviceForm = document.querySelector('#service-request-form');
const servicePatientSearch = document.querySelector('#service-patient-search');
const servicePatient = document.querySelector('#service-patient');
const serviceFacility = document.querySelector('#service-facility');
const serviceSearch = document.querySelector('#service-search');
const serviceChoice = document.querySelector('#service-choice');
const addService = document.querySelector('#add-service');
const selectedServices = document.querySelector('#selected-services');
const serviceList = document.querySelector('#service-requests-list');
let serviceCatalog = null;
let servicePatients = [];
let serviceLines = [];
let lastServiceOptions = '';
let lastServiceRequests = '';

function offlinePatientOptions(directory, patients) {
  return directory ? [
    ...patients,
    ...(directory.recentPatients ?? []).filter((row) => !patients.some(({ id }) => id === row.id)),
    ...(directory.pendingPatients ?? []).map((row) => ({ ...row, id: 'local:' + row.id, local: true })),
  ].map((row) => ({ ...row, label: row.name + ' · ' + (row.local ? 'Fiche en attente' : row.medicalRecordNumber) })) : [];
}

function renderServicePatients() {
  const query = servicePatientSearch.value.trim().toLocaleLowerCase('fr');
  const rows = servicePatients.filter(({ id, label }) => id === servicePatient.value || label.toLocaleLowerCase('fr').includes(query));
  bookingSelect(servicePatient, rows, rows.length ? 'Choisir un patient' : 'Aucun résultat');
}

function renderServiceChoices() {
  const query = serviceSearch.value.trim().toLocaleLowerCase('fr');
  const rows = (serviceCatalog?.services ?? []).filter(({ code, name, category }) =>
    [code, name, category].some((value) => String(value ?? '').toLocaleLowerCase('fr').includes(query))
    && !serviceLines.some((line) => line.code === code),
  );
  bookingSelect(serviceChoice, rows.map(({ code, name }) => ({ id: code, label: name + ' · ' + code })),
    rows.length ? 'Choisir une prestation' : 'Aucun résultat');
  addService.disabled = !serviceChoice.value || serviceLines.length >= 20;
}

function renderServiceLines() {
  selectedServices.replaceChildren();
  for (const line of serviceLines) {
    const row = document.createElement('div');
    const label = document.createElement('span');
    label.textContent = line.name;
    const quantity = document.createElement('input');
    quantity.type = 'number';
    quantity.min = '1';
    quantity.max = '1000';
    quantity.step = '1';
    quantity.required = true;
    quantity.value = String(line.quantity);
    quantity.setAttribute('aria-label', 'Quantité · ' + line.name);
    quantity.addEventListener('input', () => { line.quantity = quantity.valueAsNumber; });
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = 'Retirer';
    remove.addEventListener('click', () => {
      serviceLines = serviceLines.filter(({ code }) => line.code !== code);
      renderServiceLines();
      renderServiceChoices();
    });
    row.append(label, quantity, remove);
    selectedServices.append(row);
  }
}

function renderServiceRequests(state) {
  serviceCatalog = state.serviceCatalog;
  servicePatients = offlinePatientOptions(serviceCatalog, state.patients?.rows ?? []);
  const canRequest = servicePatients.length && serviceCatalog?.services.length && serviceCatalog.facilities.length;
  serviceEntry.hidden = !canRequest;
  if (!canRequest && (serviceEntry.open || serviceLines.length)) {
    serviceEntry.open = false;
    serviceForm.reset();
    serviceLines = [];
    renderServiceLines();
  }
  serviceOptionsStatus.textContent = !state.serviceRequestsEnabled ? ''
    : !serviceCatalog ? 'Reconnectez-vous pour actualiser le catalogue.'
      : !canRequest ? 'Un patient, un site et une prestation téléchargés sont nécessaires.'
        : serviceCatalog.truncated ? 'Le catalogue téléchargé est partiel.' : '';

  const optionsSignature = JSON.stringify([serviceCatalog, servicePatients]);
  if (optionsSignature !== lastServiceOptions) {
    lastServiceOptions = optionsSignature;
    renderServicePatients();
    bookingSelect(serviceFacility, serviceCatalog?.facilities ?? [], 'Choisir un site');
    renderServiceChoices();
  }
  const pending = state.serviceRequests ?? [];
  const sent = state.serviceRequestReceipts ?? [];
  serviceSection.hidden = !state.serviceRequestsEnabled && !pending.length && !sent.length;
  const signature = JSON.stringify([pending, sent]);
  if (signature === lastServiceRequests) return;
  lastServiceRequests = signature;
  serviceList.replaceChildren();
  for (const request of [...pending, ...sent]) {
    const row = document.createElement('li');
    const label = document.createElement('span');
    label.textContent = (request.patientLabel ?? 'Patient') + ' · ' + request.count + ' prestation(s)';
    const status = document.createElement('small');
    status.textContent = request.savedAt ? request.unpriced ? 'À tarifer à la caisse' : 'À facturer à la caisse'
      : request.status === 'failed' ? request.reviewReason ?? 'À vérifier'
        : request.waitingForPatient ? 'En attente du dossier patient' : 'À transmettre';
    row.append(label, status);
    serviceList.append(row);
  }
}

servicePatientSearch.addEventListener('input', renderServicePatients);
serviceSearch.addEventListener('input', renderServiceChoices);
serviceChoice.addEventListener('change', () => { addService.disabled = !serviceChoice.value || serviceLines.length >= 20; });
addService.addEventListener('click', () => {
  const selected = serviceCatalog?.services.find(({ code }) => code === serviceChoice.value);
  if (!selected || serviceLines.length >= 20 || serviceLines.some(({ code }) => code === selected.code)) return;
  serviceLines = [...serviceLines, { code: selected.code, name: selected.name, quantity: 1 }];
  renderServiceLines();
  renderServiceChoices();
});
serviceForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const submit = serviceForm.querySelector('button[type="submit"]');
  submit.disabled = true;
  try {
    const state = await window.doclynOffline.requestService({
      ...(servicePatient.value.startsWith('local:')
        ? { patientRegistration: servicePatient.value.slice('local:'.length) }
        : { patientId: servicePatient.value }),
      facilityId: serviceFacility.value,
      services: serviceLines.map(({ code, quantity }) => ({ code, quantity })),
    });
    serviceForm.reset();
    serviceLines = [];
    serviceEntry.open = false;
    renderServiceLines();
    renderServicePatients();
    renderServiceChoices();
    render(state);
    serviceStatus.textContent = 'Demande enregistrée sur ce poste. Elle sera transmise à la caisse à la reconnexion.';
  } catch (failure) {
    const message = failure instanceof Error ? failure.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : '';
    serviceStatus.textContent = message || 'Impossible d’enregistrer cette demande.';
  } finally {
    submit.disabled = false;
  }
});

const bookingSection = document.querySelector('#offline-bookings');
const bookingList = document.querySelector('#booking-list');
const bookingStatus = document.querySelector('#booking-status');
const bookingOptionsStatus = document.querySelector('#booking-options-status');
const bookingEntry = document.querySelector('#booking-entry');
const bookingForm = document.querySelector('#booking-form');
const bookingSearch = document.querySelector('#booking-search');
const bookingPatient = document.querySelector('#booking-patient');
const bookingPractitioner = document.querySelector('#booking-practitioner');
const bookingFacility = document.querySelector('#booking-facility');
const bookingSlot = document.querySelector('#booking-slot');
const bookingDuration = document.querySelector('#booking-duration');
const bookingLocalTime = document.querySelector('#booking-local-time');
let bookingOptions = null;
let bookingPatients = [];
let lastBookingOptions = '';

function bookingSelect(element, rows, placeholder) {
  const selected = element.value;
  element.replaceChildren(new Option(placeholder, ''));
  for (const row of rows) element.add(new Option(row.label ?? row.name, row.id));
  if (rows.some(({ id }) => id === selected)) element.value = selected;
}

function renderBookingPatients() {
  const query = bookingSearch.value.trim().toLocaleLowerCase('fr');
  const rows = bookingPatients.filter(({ id, label }) => id === bookingPatient.value || label.toLocaleLowerCase('fr').includes(query));
  bookingSelect(bookingPatient, rows, rows.length ? 'Choisir un patient' : 'Aucun résultat');
}

function renderBookingTime() {
  const site = bookingOptions?.facilities.find(({ id }) => id === bookingFacility.value);
  const slot = new Date(bookingSlot.value);
  bookingLocalTime.textContent = '';
  if (!site?.timezone || !Number.isFinite(slot.getTime())) return;
  try {
    const dateAtSite = new Intl.DateTimeFormat('fr', {
      timeZone: site.timezone, dateStyle: 'medium', timeStyle: 'short',
    }).format(slot);
    bookingLocalTime.textContent = 'Heure au site ' + site.name + ' · ' + dateAtSite;
  } catch {
    bookingLocalTime.textContent = 'Le fuseau horaire du site est indisponible.';
  }
}

function renderBookingOptions(state) {
  bookingOptions = state.bookingOptions;
  bookingPatients = offlinePatientOptions(bookingOptions, state.patients?.rows ?? []);
  const available = bookingPatients.length && bookingOptions?.practitioners.length && bookingOptions.facilities.length;
  bookingEntry.hidden = !available;
  if (!available) {
    bookingEntry.open = false;
    bookingForm.reset();
  }
  bookingOptionsStatus.textContent = !state.bookingEnabled ? ''
    : !bookingOptions ? 'Reconnectez-vous pour mettre à jour les options de réservation.'
      : !available ? 'Sélectionnez un patient affecté ou saisi sur ce poste. Un praticien et un site doivent être téléchargés.'
        : bookingOptions.truncated ? 'Le répertoire téléchargé est partiel.' : '';
  const signature = JSON.stringify([bookingOptions, bookingPatients]);
  if (signature === lastBookingOptions) return;
  lastBookingOptions = signature;
  renderBookingPatients();
  bookingSelect(bookingPractitioner, bookingOptions?.practitioners ?? [], 'Choisir un praticien');
  bookingSelect(bookingFacility, bookingOptions?.facilities ?? [], 'Choisir un site');
  renderBookingTime();
}

bookingSearch.addEventListener('input', renderBookingPatients);
bookingFacility.addEventListener('change', renderBookingTime);
bookingSlot.addEventListener('input', renderBookingTime);
bookingForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const submit = bookingForm.querySelector('button[type="submit"]');
  submit.disabled = true;
  try {
    const state = await window.doclynOffline.bookAppointment({
      ...(bookingPatient.value.startsWith('local:')
        ? { patientRegistration: bookingPatient.value.slice('local:'.length) }
        : { patientId: bookingPatient.value }),
      practitionerId: bookingPractitioner.value,
      facilityId: bookingFacility.value,
      scheduledAt: new Date(bookingSlot.value).toISOString(),
      durationMinutes: bookingDuration.value ? bookingDuration.valueAsNumber : undefined,
    });
    bookingForm.reset();
    bookingEntry.open = false;
    renderBookingPatients();
    renderBookingTime();
    render(state);
    bookingStatus.textContent = 'Demande enregistrée sur ce poste. Le serveur doit confirmer le créneau.';
  } catch (failure) {
    const message = failure instanceof Error ? failure.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : '';
    bookingStatus.textContent = message || 'Impossible d’enregistrer cette demande.';
  } finally {
    submit.disabled = false;
  }
});

let lastBookings = '';

function renderBookings(state) {
  const pending = state.bookings ?? [];
  const confirmed = state.bookingReceipts ?? [];
  const signature = JSON.stringify([pending, confirmed, state.bookingEnabled]);
  if (signature === lastBookings) return;
  lastBookings = signature;
  bookingSection.hidden = !state.bookingEnabled && pending.length + confirmed.length === 0;
  bookingList.replaceChildren();
  for (const row of [...pending, ...confirmed]) {
    const item = document.createElement('li');
    const date = document.createElement('span');
    date.textContent = (row.patientLabel ? row.patientLabel + ' · ' : '') + calendarDate.format(new Date(row.scheduledAt));
    const status = document.createElement('small');
    status.textContent = row.confirmationCode ? 'Confirmé · ' + row.confirmationCode
      : row.status === 'failed' ? row.reviewReason ?? 'À vérifier'
        : row.waitingForPatient ? 'En attente du dossier patient' : 'En attente de confirmation';
    item.append(date, status);
    if (row.status === 'failed') {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = 'Reprendre en brouillon';
      button.addEventListener('click', async () => {
        button.disabled = true;
        try {
          render(await window.doclynOffline.recoverBooking(row.id));
          bookingStatus.textContent = 'Le brouillon est disponible dans le formulaire de réservation.';
        } catch (failure) {
          const message = failure instanceof Error ? failure.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : '';
          bookingStatus.textContent = message || 'Impossible de reprendre ce rendez-vous.';
        } finally {
          button.disabled = false;
        }
      });
      item.append(button);
    }
    bookingList.append(item);
  }
}

const draftsSection = document.querySelector('#offline-drafts');
const draftList = document.querySelector('#draft-list');
let lastDraftList = '';

function renderDrafts(state) {
  const drafts = state.drafts ?? [];
  const signature = JSON.stringify(drafts);
  if (signature === lastDraftList) return;
  lastDraftList = signature;
  draftsSection.hidden = drafts.length === 0;
  draftList.replaceChildren();
  for (const draft of drafts) {
    const row = document.createElement('li');
    const title = document.createElement('span');
    title.textContent = draft.title;
    const date = document.createElement('small');
    date.textContent = calendarDate.format(new Date(draft.savedAt));
    row.append(title, date);
    draftList.append(row);
  }
}

const tablesSection = document.querySelector('#offline-tables');
const tableSelection = document.querySelector('#table-selection');
const tableStatus = document.querySelector('#table-status');
const tableContent = document.querySelector('#table-content');
const tableControls = document.querySelector('#table-controls');
const tablePrevious = document.querySelector('#table-previous');
const tableNext = document.querySelector('#table-next');
const tableSearch = document.querySelector('#table-search');
const tableEmpty = document.querySelector('#table-empty');
let savedTables = [];
let tableRequest = 0;

function filterSelectedTable() {
  const query = tableSearch.value.trim().toLocaleLowerCase('fr');
  const rows = [...tableContent.querySelectorAll('tbody tr[data-record]')];
  for (const row of rows) {
    row.hidden = ![...row.cells].some((cell) => cell.textContent.toLocaleLowerCase('fr').includes(query));
  }
  tableEmpty.hidden = !query || !rows.length || rows.some((row) => !row.hidden);
}

async function renderSelectedTable() {
  const request = ++tableRequest;
  tableContent.replaceChildren();
  tableStatus.textContent = '';
  tableControls.hidden = true;
  tableEmpty.hidden = true;
  if (!tableSelection.value) return;
  try {
    const table = await window.doclynOffline.table(tableSelection.value);
    if (request !== tableRequest) return;
    if (!table) {
      tableStatus.textContent = 'Cette copie n’est plus disponible.';
      return;
    }
    tableStatus.textContent = 'Page ' + table.page + ' · Copie du ' + calendarDate.format(new Date(table.savedAt));
    const listKey = table.listKey ?? table.key.split(':', 2).join(':');
    const pages = savedTables.filter((entry) => (entry.listKey ?? entry.key.split(':', 2).join(':')) === listKey)
      .sort((left, right) => left.page - right.page);
    const index = pages.findIndex(({ key }) => key === table.key);
    tablePrevious.dataset.target = pages[index - 1]?.key ?? '';
    tableNext.dataset.target = pages[index + 1]?.key ?? '';
    tablePrevious.disabled = !tablePrevious.dataset.target;
    tableNext.disabled = !tableNext.dataset.target;
    tableControls.hidden = false;
    const grid = document.createElement('table');
    const header = grid.createTHead().insertRow();
    for (const name of table.columns) {
      const column = document.createElement('th');
      column.scope = 'col';
      column.textContent = name;
      header.append(column);
    }
    const body = grid.createTBody();
    for (const row of table.rows) {
      const line = body.insertRow();
      line.dataset.record = '';
      for (const value of row) line.insertCell().textContent = value;
    }
    if (!table.rows.length) {
      const empty = body.insertRow().insertCell();
      empty.colSpan = table.columns.length;
      empty.textContent = 'Aucune ligne dans cette copie.';
    }
    tableContent.append(grid);
    filterSelectedTable();
  } catch {
    if (request === tableRequest) tableStatus.textContent = 'Impossible d’ouvrir la copie locale.';
  }
}

function renderTables(state) {
  const tables = state.tables ?? [];
  tablesSection.hidden = tables.length === 0;
  if (JSON.stringify(tables) === JSON.stringify(savedTables)) return;
  const selected = tableSelection.value;
  savedTables = tables;
  tableSelection.replaceChildren(new Option('Choisir une liste', ''));
  const orderedTables = [...tables].sort((left, right) =>
    left.title.localeCompare(right.title, 'fr') || left.page - right.page);
  for (const table of orderedTables) {
    const label = [table.title, `Page ${table.page}`];
    if (table.pageSize) label.push(`${table.pageSize} par page`);
    if (table.filtered) label.push('Filtrée', calendarDate.format(new Date(table.savedAt)));
    tableSelection.add(new Option(label.join(' · '), table.key));
  }
  if (tables.some(({ key }) => key === selected)) tableSelection.value = selected;
  void renderSelectedTable();
}

tableSelection.addEventListener('change', () => {
  tableSearch.value = '';
  void renderSelectedTable();
});
tableSearch.addEventListener('input', filterSelectedTable);
for (const button of [tablePrevious, tableNext]) {
  button.addEventListener('click', () => {
    if (!button.dataset.target) return;
    tableSelection.value = button.dataset.target;
    void renderSelectedTable();
  });
}
const taskDue = document.querySelector('#task-due');
const calendarSection = document.querySelector('#calendar');
const calendarStatus = document.querySelector('#calendar-status');
const calendarList = document.querySelector('#calendar-list');
const eventEntry = document.querySelector('#event-entry');
const eventForm = document.querySelector('#event-form');
const eventTitle = document.querySelector('#event-title');
const eventDate = document.querySelector('#event-date');
const eventStatus = document.querySelector('#event-status');
const calendarDate = new Intl.DateTimeFormat('fr', { dateStyle: 'medium', timeStyle: 'short' });
const calendarTaskStates = { pending: 'À transmettre', failed: 'À vérifier', 'done-pending': 'Terminée sur ce poste', DONE: 'Terminée',
  PENDING: 'À faire', IN_PROGRESS: 'En cours', IN_REVIEW: 'À relire' };
const calendarDateFilter = document.querySelector('#calendar-date-filter');
const calendarViewFilter = document.querySelector('#calendar-view-filter');
const calendarClearFilter = document.querySelector('#calendar-clear-filter');
let calendarState;

function calendarRange(date, view) {
  const start = new Date(date + 'T00:00:00');
  if (!Number.isFinite(start.getTime())) return null;
  if (view === 'month') start.setDate(1);
  if (view === 'week') start.setDate(start.getDate() - (start.getDay() + 6) % 7);
  const end = new Date(start);
  if (view === 'month') end.setMonth(end.getMonth() + 1);
  else end.setDate(end.getDate() + (view === 'week' ? 7 : 1));
  return [start, end];
}

let lastCalendar = '';

function renderCalendar(state) {
  calendarState = state;
  calendarSection.hidden = !state.calendarEnabled;
  const calendar = state.calendar;
  eventEntry.hidden = !calendar?.cached;
  if (calendarSection.hidden) {
    eventEntry.open = false;
    eventForm.reset();
    eventStatus.textContent = '';
  }
  const dateFilter = calendarDateFilter.value;
  const view = calendarViewFilter.value;
  const signature = JSON.stringify([calendar, dateFilter, view]);
  if (signature === lastCalendar) return;
  lastCalendar = signature;
  calendarStatus.textContent = calendar?.cached
    ? calendar.rows.length
      ? calendar.truncated ? 'Le calendrier affiche les 200 premières entrées téléchargées.' : ''
      : 'Aucun événement ni échéance dans le calendrier téléchargé.'
    : 'Reconnectez-vous pour mettre à jour le calendrier.';
  calendarList.replaceChildren();
  const range = dateFilter ? calendarRange(dateFilter, view) : null;
  let count = 0;
  for (const row of calendar?.rows ?? []) {
    const date = new Date(row.scheduledAt);
    if (!Number.isFinite(date.getTime()) || (range && (date < range[0] || date >= range[1]))) continue;
    count++;
    const item = document.createElement('li');
    const name = document.createElement('span');
    name.textContent = row.title;
    const category = document.createElement('small');
    category.textContent = row.kind === 'tasks' ? calendarTaskStates[row.status] ?? 'Tâche'
      : row.status === 'pending' || row.status === 'failed' ? calendarTaskStates[row.status] : 'Événement partagé';
    name.append(document.createElement('br'), category);
    const time = document.createElement('time');
    time.dateTime = date.toISOString();
    time.textContent = calendarDate.format(date);
    item.append(name, time);
    calendarList.append(item);
  }
  if (range && !count && calendar?.cached) {
    calendarStatus.textContent = 'Aucune entrée téléchargée pour cette période.' + (calendar.truncated ? ' La copie est partielle.' : '');
  }
}

calendarDateFilter.addEventListener('change', () => { if (calendarState) renderCalendar(calendarState); });
calendarViewFilter.addEventListener('change', () => { if (calendarState) renderCalendar(calendarState); });
calendarClearFilter.addEventListener('click', () => {
  calendarDateFilter.value = '';
  if (calendarState) renderCalendar(calendarState);
});

eventForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const submit = eventForm.querySelector('button');
  submit.disabled = true;
  try {
    const state = await window.doclynOffline.addEvent({
      title: eventTitle.value, scheduledAt: new Date(eventDate.value).toISOString(),
    });
    eventForm.reset();
    eventStatus.textContent = 'Événement enregistré sur ce poste. Il sera publié à la reconnexion.';
    render(state);
  } catch {
    eventStatus.textContent = 'Impossible d’enregistrer l’événement. Vérifiez les champs et l’accès au calendrier.';
  } finally {
    submit.disabled = false;
  }
});

const messages = document.querySelector('#messages');
const messageStatus = document.querySelector('#messages-status');
const messageForm = document.querySelector('#message-form');
const contactSearch = document.querySelector('#message-search');
const recipient = document.querySelector('#message-recipient');
const messageBody = document.querySelector('#message-body');
const messageList = document.querySelector('#pending-messages');
let destinations = [];
let lastContacts = '';
let lastOutbox = '';
let messageError = '';

function renderRecipients() {
  const selected = recipient.value;
  const query = contactSearch.value.trim().toLocaleLowerCase('fr');
  const matches = destinations.filter(({ value, label }) => value === selected || label.toLocaleLowerCase('fr').includes(query));
  recipient.replaceChildren(new Option(matches.length ? 'Choisir un destinataire' : 'Aucun résultat', ''));
  for (const destination of matches) recipient.add(new Option(destination.label, destination.value));
  if (matches.some(({ value }) => value === selected)) recipient.value = selected;
}

function renderMessages(state) {
  messages.hidden = !state.messagesEnabled && !state.channelsEnabled;
  const savedContacts = state.contacts;
  const savedChannels = state.channels;
  destinations = [
    ...(savedContacts?.rows ?? []).map(({ id, name }) => ({ value: 'contact:' + id, label: name })),
    ...(savedChannels?.rows ?? []).map(({ id, name }) => ({ value: 'channel:' + id, label: '# ' + name })),
  ];
  messageForm.hidden = destinations.length === 0;
  if (messages.hidden) {
    messageForm.reset();
    messageError = '';
  }
  const directoryExpired = (state.messagesEnabled && !savedContacts) || (state.channelsEnabled && !savedChannels);
  messageStatus.textContent = messageError || (directoryExpired ? 'Reconnectez-vous pour mettre à jour les destinataires.'
    : savedContacts?.truncated || savedChannels?.truncated ? 'Le répertoire téléchargé est partiel.'
      : !destinations.length ? 'Aucun destinataire disponible.' : '');
  if (state.lastMessageSync && !messageError) {
    messageStatus.textContent += ' Dernier envoi le ' + calendarDate.format(new Date(state.lastMessageSync)) + '.';
  }
  const signature = JSON.stringify(destinations);
  if (signature !== lastContacts) {
    lastContacts = signature;
    renderRecipients();
  }

  const outbox = state.pendingMessages ?? [];
  const outboxSignature = JSON.stringify(outbox);
  if (outboxSignature === lastOutbox) return;
  lastOutbox = outboxSignature;
  const opened = new Set([...messageList.querySelectorAll('details[open]')].map((row) => row.dataset.id));
  messageList.replaceChildren();
  for (const row of outbox) {
    const details = document.createElement('details');
    details.dataset.id = row.id;
    details.open = opened.has(row.id);
    const summary = document.createElement('summary');
    summary.textContent = (row.name ?? (row.channel ? 'Message de canal' : 'Message direct')) + (row.status === 'failed' ? ' · À vérifier' : ' · À transmettre');
    const body = document.createElement('p');
    body.textContent = row.body;
    details.append(summary, body);
    if (row.status === 'failed') {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = 'Supprimer de la file locale';
      button.addEventListener('click', async () => {
        button.disabled = true;
        try {
          render(await window.doclynOffline.discardMessage(row.id));
        } catch {
          messageError = 'Impossible de retirer ce message de la file locale.';
          await read();
        } finally {
          button.disabled = false;
        }
      });
      details.append(button);
    }
    messageList.append(details);
  }
}

contactSearch.addEventListener('input', renderRecipients);
messageForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const submit = messageForm.querySelector('button');
  submit.disabled = true;
  try {
    const [type, id] = recipient.value.split(':');
    const state = await window.doclynOffline.addMessage({
      ...(type === 'channel' ? { channelId: id } : { recipientId: id }),
      body: messageBody.value,
    });
    messageBody.value = '';
    pendingForms.delete(messageForm);
    messageError = '';
    render(state);
  } catch {
    messageError = 'Impossible d’enregistrer le message. Vérifiez le destinataire et le texte.';
    await read();
  } finally {
    submit.disabled = false;
  }
});

const historyPanel = document.querySelector('#message-history');
const historyStatus = document.querySelector('#history-status');
const historyContent = document.querySelector('#history-content');
const historyContact = document.querySelector('#history-contact');
const historyList = document.querySelector('#history-list');
let historyRows = [];
let lastHistory = '';
let activeMessageThread;

function restoreMessageThread(thread) {
  if (!thread) return;
  if (destinations.some(({ value }) => value === thread)) {
    contactSearch.value = '';
    renderRecipients();
    recipient.value = thread;
    activeMessageThread = thread;
  }
  if (historyRows.some(({ threadId }) => threadId === thread)) {
    historyContact.value = thread;
    historyPanel.open = true;
    activeMessageThread = thread;
    renderConversation();
  }
}

function renderConversation() {
  historyList.replaceChildren();
  const conversation = historyRows.filter((row) => row.threadId === historyContact.value);
  for (const row of conversation.slice().reverse()) {
    const entry = document.createElement('li');
    const sender = document.createElement('strong');
    sender.textContent = row.mine ? 'Vous' : row.sender;
    const date = new Date(row.createdAt);
    const time = document.createElement('time');
    time.dateTime = date.toISOString();
    time.textContent = ' · ' + calendarDate.format(date);
    const body = document.createElement('p');
    body.textContent = row.body;
    entry.append(sender, time, body);
    historyList.append(entry);
  }
  historyList.scrollTop = historyList.scrollHeight;
}

function renderMessageHistory(state) {
  historyPanel.hidden = !state.messageHistoryEnabled && !state.channelHistoryEnabled;
  if (historyPanel.hidden) historyPanel.open = false;
  const history = state.messageHistory;
  const channels = state.channelHistory;
  const unavailable = (state.messageHistoryEnabled && !history) || (state.channelHistoryEnabled && !channels);
  const signature = JSON.stringify([history, channels, unavailable]);
  if (lastHistory === signature) return;
  lastHistory = signature;
  historyRows = [
    ...(history?.rows ?? []).map((row) => ({ ...row, threadId: 'contact:' + row.contactId, title: row.contactName, sender: row.contactName })),
    ...(channels?.rows ?? []).map((row) => ({ ...row, threadId: 'channel:' + row.channelId, title: '# ' + row.channelName, sender: row.senderName })),
  ].sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt));
  historyContent.hidden = !historyRows.length;
  historyStatus.textContent = unavailable ? 'Reconnectez-vous pour mettre à jour les conversations indisponibles.'
    : !historyRows.length ? 'Aucune conversation récente téléchargée.'
      : history?.truncated || channels?.truncated ? 'Seuls les messages les plus récents ont été téléchargés.' : '';
  const selected = historyContact.value;
  const conversations = new Map(historyRows.map(({ threadId, title }) => [threadId, title]));
  historyContact.replaceChildren(...Array.from(conversations, ([id, name]) => new Option(name, id)));
  if (conversations.has(selected)) historyContact.value = selected;
  renderConversation();
}

historyContact.addEventListener('change', () => {
  activeMessageThread = historyContact.value;
  renderConversation();
});
recipient.addEventListener('change', () => { activeMessageThread = recipient.value; });
historyPanel.addEventListener('toggle', () => {
  if (historyPanel.open) historyList.scrollTop = historyList.scrollHeight;
});

const alertsSection = document.querySelector('#offline-alerts');
const alertsStatus = document.querySelector('#alerts-status');
const alertsList = document.querySelector('#alerts-list');
let lastAlerts = '';

function renderAlerts(state) {
  alertsSection.hidden = !state.alertsEnabled;
  const alerts = state.alerts;
  const signature = JSON.stringify(alerts ?? null);
  if (signature === lastAlerts) return;
  lastAlerts = signature;

  const rows = alerts?.rows ?? [];
  alertsStatus.textContent = !alerts ? 'Reconnectez-vous pour mettre à jour les notifications.'
    : !rows.length ? 'Aucune notification disponible.'
      : alerts.truncated ? 'Les 100 dernières notifications ont été téléchargées.' : '';
  const opened = new Set([...alertsList.querySelectorAll('details[open]')].map((row) => row.dataset.id));
  alertsList.replaceChildren();
  for (const row of rows) {
    const details = document.createElement('details');
    details.dataset.id = row.id;
    details.open = opened.has(row.id);
    const summary = document.createElement('summary');
    const label = row.localRead === 'failed' ? ' · Lecture à vérifier'
      : row.localRead === 'pending' ? ' · Lue sur ce poste' : row.status === 'READ' ? ' · Lue' : ' · Non lue';
    summary.textContent = row.subject + label;
    const date = new Date(row.createdAt);
    const body = document.createElement('p');
    body.textContent = row.body;
    details.append(summary, body);
    if (Number.isFinite(date.getTime())) {
      const time = document.createElement('time');
      time.dateTime = date.toISOString();
      time.textContent = calendarDate.format(date);
      details.append(time);
    }
    if (!row.localRead && row.status !== 'READ') {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = 'Marquer comme lue';
      button.setAttribute('aria-label', button.textContent + ' · ' + row.subject);
      button.addEventListener('click', async () => {
        button.disabled = true;
        try {
          render(await window.doclynOffline.markAlertRead(row.id));
        } catch {
          alertsStatus.textContent = 'Impossible de marquer la notification comme lue.';
        } finally {
          button.disabled = false;
        }
      });
      details.append(document.createElement('br'), button);
    }
    alertsList.append(details);
  }
}

const patients = document.querySelector('#patients');
const patientList = document.querySelector('#patient-list');
const patientStatus = document.querySelector('#patient-status');
const patientSearch = document.querySelector('#patient-search');
const patientSummaryStatus = document.querySelector('#patient-summary-status');
const patientStaysStatus = document.querySelector('#patient-stays-status');
const birthDate = new Intl.DateTimeFormat('fr', { dateStyle: 'medium', timeZone: 'UTC' });
let patientIndex;
let patientSummary;
let patientStays;
let lastPatientList = '';
const nursing = document.querySelector('#nursing');
const nursingStatus = document.querySelector('#nursing-status');
const noteForm = document.querySelector('#note-form');
const notePatient = document.querySelector('#note-patient');
const noteText = document.querySelector('#note-text');
const vitalsFields = document.querySelector('#note-vitals');
const vitalInputs = [...vitalsFields.querySelectorAll('input')];
const pendingNotes = document.querySelector('#pending-notes');
let nursingMessage = '';
let lastRoster = '';
let lastNotes = '';

function renderNursing(state) {
  nursing.hidden = !state.nursingEnabled;
  const patients = state.nursingPatients ?? [];
  noteForm.hidden = !patients.length;
  vitalsFields.hidden = !state.nursingVitalsEnabled;
  vitalsFields.disabled = !state.nursingVitalsEnabled;
  nursingStatus.textContent = nursingMessage || (state.nursingPatients
    ? patients.length ? 'Les notes seront transmises automatiquement à la reconnexion.' : 'Aucun patient affecté.'
    : 'L’accès aux notes doit être vérifié à la reconnexion.');
  if (state.lastNursingSync && !nursingMessage) {
    nursingStatus.textContent += ' Dernière transmission le ' + new Date(state.lastNursingSync).toLocaleString('fr') + '.';
  }
  const roster = JSON.stringify(patients);
  if (roster !== lastRoster) {
    lastRoster = roster;
    const selected = notePatient.value;
    const selectedAdmission = notePatient.selectedOptions[0]?.dataset.admissionId ?? '';
    notePatient.replaceChildren(new Option('Choisir un patient', ''));
    for (const patient of patients) {
      const label = patient.name + ' · ' + patient.medicalRecordNumber
        + (patient.admissionId ? ' · Séjour en cours' : ' · Hors séjour');
      const option = new Option(label, patient.id);
      option.dataset.admissionId = patient.admissionId ?? '';
      notePatient.add(option);
    }
    if (patients.some(({ id, admissionId }) => id === selected && (admissionId ?? '') === selectedAdmission)) {
      notePatient.value = selected;
    } else if (selected) {
      noteText.value = '';
      for (const field of vitalInputs) field.value = '';
    }
  }
  const notes = state.pendingNotes ?? [];
  if (JSON.stringify(notes) === lastNotes) return;
  lastNotes = JSON.stringify(notes);
  const opened = new Set([...pendingNotes.querySelectorAll('details[open]')].map((entry) => entry.dataset.id));
  pendingNotes.replaceChildren();
  for (const row of notes) {
    const label = (row.patientName ?? 'Note infirmière') + ' · ' + new Date(row.recordedAt).toLocaleString('fr')
      + (row.status === 'failed' ? ' · ' + (row.reviewReason ?? 'À vérifier dans Doclyn') : ' · À transmettre');
    if (!row.note) {
      const entry = document.createElement('p');
      entry.textContent = label;
      pendingNotes.append(entry);
      continue;
    }
    const details = document.createElement('details');
    details.dataset.id = row.id;
    details.open = opened.has(row.id);
    const summary = document.createElement('summary');
    summary.textContent = label;
    const body = document.createElement('p');
    body.textContent = row.note;
    details.append(summary, body);
    const measures = vitalInputs.filter(({ name }) => row.vitals?.[name] !== undefined);
    if (measures.length) {
      const list = document.createElement('dl');
      list.className = 'vitals-summary';
      for (const field of measures) {
        const label = document.createElement('dt');
        label.textContent = field.labels[0].textContent.trim();
        const value = document.createElement('dd');
        value.textContent = row.vitals[field.name].toLocaleString('fr');
        list.append(label, value);
      }
      details.append(list);
    }
    pendingNotes.append(details);
  }
}

noteForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const submit = noteForm.querySelector('button');
  submit.disabled = true;
  try {
    const state = await window.doclynOffline.addNote({
      patientId: notePatient.value,
      admissionId: notePatient.selectedOptions[0]?.dataset.admissionId || null,
      note: noteText.value,
      vitals: Object.fromEntries(vitalInputs.filter((field) => !vitalsFields.disabled && field.value !== '')
        .map((field) => [field.name, field.valueAsNumber])),
    });
    noteText.value = '';
    pendingForms.delete(noteForm);
    for (const field of vitalInputs) field.value = '';
    nursingMessage = '';
    render(state);
  } catch {
    nursingMessage = 'La note n’a pas été enregistrée. Vérifiez le dossier et l’accès hors ligne.';
    await read();
  } finally {
    submit.disabled = false;
  }
});

const patientDirectory = document.querySelector('#patient-directory');
const localPatientRecord = document.querySelector('#local-patient-record');
const localPatientName = document.querySelector('#local-patient-name');
const localPatientReference = document.querySelector('#local-patient-reference');
const localPatientStatus = document.querySelector('#local-patient-status');
const localPatientFields = document.querySelector('#local-patient-fields');
const localPatientSections = [...document.querySelectorAll('#local-patient-navigation button')];
let localPatientSection = 'summary';
let consultationRequest = 0;
let patientHistoryExpiry;
const historyFieldLabels = {
  scheduledAt: 'Programmé le', practitionerName: 'Praticien', reason: 'Motif', status: 'Statut',
  createdAt: 'Créé le', chiefComplaint: 'Motif', assessment: 'Évaluation', plan: 'Plan',
  prescriberName: 'Prescripteur', items: 'Éléments prescrits', admittedAt: 'Admission', dischargedAt: 'Sortie',
  wardName: 'Service', roomNumber: 'Chambre', bedCode: 'Lit', tests: 'Examens', orderedByName: 'Demandé par',
  modality: 'Modalité', bodyPart: 'Zone examinée', report: 'Compte rendu', title: 'Titre', type: 'Type',
  testCode: 'Code examen', result: 'Résultat', referenceRange: 'Intervalle de référence', validatedAt: 'Validé le',
  issuedAt: 'Émise le', invoiceNumber: 'N° facture', total: 'Total', balanceDue: 'Solde', currency: 'Devise',
};

function localHistoryValue(key, value) {
  if (Array.isArray(value)) {
    return value.map((item) => typeof item === 'string' ? item : Object.values(item).join(' · ')).join(' / ');
  }
  if (value && typeof value === 'object') return Object.values(value).map((item) => localHistoryValue('', item)).join(' · ');
  if (typeof value !== 'string') return String(value ?? '');
  if (key.endsWith('At') && Number.isFinite(Date.parse(value))) return calendarDate.format(new Date(value));
  return value.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}
let selectedPatientId;
let patientPage = 1;
const patientPageSize = 50;
const patientPagination = document.querySelector('#patient-pagination');
const patientPrevious = document.querySelector('#patient-previous');
const patientNext = document.querySelector('#patient-next');
const patientPageLabel = document.querySelector('#patient-page');
let patientToRestore;

window.restoreLocalPatient = (patientId) => {
  patientToRestore = patientId;
  restorePreparedPatient();
};

function restorePreparedPatient() {
  if (!patientToRestore || !patientIndex) return;
  const patientId = patientToRestore;
  patientToRestore = undefined;
  if (!patientIndex.rows.some(({ id }) => id === patientId)) return;
  selectedPatientId = patientId;
  showWorkspaceView({ id: 'patients', title: 'Patients' });
  renderLocalPatient();
}

function closeLocalPatient() {
  clearTimeout(patientHistoryExpiry);
  selectedPatientId = undefined;
  localPatientSection = 'summary';
  localPatientRecord.hidden = true;
  localPatientName.textContent = '';
  localPatientReference.textContent = '';
  localPatientStatus.textContent = '';
  localPatientFields.replaceChildren();
  patientDirectory.hidden = false;
}

document.querySelector('#patient-back').addEventListener('click', () => {
  closeLocalPatient();
  patientSearch.focus();
});

for (const button of localPatientSections) {
  button.addEventListener('click', () => {
    localPatientSection = button.dataset.section;
    renderLocalPatient();
  });
}

function addLocalPatientSection(title, values) {
  const section = document.createElement('section');
  const heading = document.createElement('h3');
  heading.textContent = title;
  const fields = document.createElement('dl');
  for (const [name, value] of values) {
    const field = document.createElement('dt');
    field.textContent = name;
    const data = document.createElement('dd');
    data.textContent = value || 'Non renseigné';
    fields.append(field, data);
  }
  section.append(heading, fields);
  localPatientFields.append(section);
  return section;
}

function renderPatientHistory(patient, section, stays) {
  const request = ++consultationRequest;
  localPatientStatus.textContent = 'Chargement de la copie locale…';
  void window.doclynOffline.patientHistory(patient.id).then((history) => {
    if (request !== consultationRequest || selectedPatientId !== patient.id || localPatientSection !== section) return;
    const copy = history[section];
    const labResults = section === 'lab' ? history.labResults : undefined;
    const expiries = [copy, labResults].filter(Boolean).map(({ savedAt }) => savedAt + 8 * 60 * 60 * 1000);
    if (expiries.length) {
      patientHistoryExpiry = setTimeout(renderLocalPatient, Math.max(0, Math.min(...expiries) - Date.now() + 100));
    }
    if (!copy && section === 'consultations') return renderLocalConsultations(patient);
    if (!copy && section === 'admissions') {
      localPatientStatus.textContent = patientStays
        ? 'Copie des séjours en cours du ' + calendarDate.format(new Date(patientStays.generatedAt)) + ' · Lecture seule'
        : 'Aucune copie locale des hospitalisations disponible.';
      if (!stays.length && patientStays) localPatientFields.textContent = 'Aucun séjour en cours dans cette copie.';
      for (const stay of stays) {
        addLocalPatientSection('Séjour en cours au téléchargement', [
          ['Admission', localHistoryValue('admittedAt', stay.admittedAt)],
          ['Site', stay.facilityName], ['Service', stay.wardName],
          ['Chambre', stay.roomNumber], ['Lit', stay.bedCode],
        ]);
      }
      return;
    }
    localPatientStatus.textContent = copy
      ? 'Copie du ' + calendarDate.format(new Date(copy.savedAt)) + ' · Lecture seule' + (copy.partial ? ' · Copie partielle' : '')
      : 'Aucune copie locale disponible pour cette section.';
    if (section === 'lab' && history.labResults) {
      for (const { id, ...row } of history.labResults.rows) {
        addLocalPatientSection('Résultat validé', Object.entries(row).map(([key, value]) =>
          [historyFieldLabels[key] ?? key, localHistoryValue(key, value)]));
      }
    }
    if (!copy) return;
    if (!copy.rows.length && !localPatientFields.childElementCount) {
      localPatientFields.textContent = 'Aucun élément dans cette copie.';
      return;
    }
    const title = localPatientSections.find((button) => button.dataset.section === section)?.textContent ?? '';
    for (const { id, hasExamImage, fileId, contentType, ...row } of copy.rows) {
      const card = addLocalPatientSection(title, Object.entries(row).map(([key, value]) =>
        [historyFieldLabels[key] ?? key, localHistoryValue(key, value)]));
      const documentAttachment = section === 'documents' && Boolean(fileId);
      if (documentAttachment || (section === 'billing' && !['DRAFT', 'CANCELLED', 'VOID'].includes(row.status))) {
        const pdf = document.createElement('button');
        pdf.type = 'button';
        pdf.textContent = documentAttachment ? 'Télécharger la pièce jointe' : 'Télécharger le PDF';
        card.append(pdf);
        pdf.addEventListener('click', async () => {
          pdf.disabled = true;
          try {
            const copy = documentAttachment ? await window.doclynOffline.documentAttachment(patient.id, id)
              : await window.doclynOffline.invoicePdf(patient.id, id);
            if (!card.isConnected || selectedPatientId !== patient.id || localPatientSection !== section) return;
            if (!copy) {
              pdf.textContent = 'Copie locale indisponible';
              return;
            }
            const bytes = Uint8Array.from(atob(copy.data), (character) => character.charCodeAt(0));
            const url = URL.createObjectURL(new Blob([bytes], { type: copy.type }));
            const link = document.createElement('a');
            link.href = url;
            const reference = String((documentAttachment ? row.title : row.invoiceNumber) ?? '').replace(/[^a-z0-9_-]/gi, '-').slice(0, 80);
            const prefix = documentAttachment ? 'Document' : 'Facture';
            const extension = new Map([
              ['application/pdf', 'pdf'], ['image/png', 'png'], ['image/jpeg', 'jpg'],
              ['image/webp', 'webp'], ['text/plain', 'txt'], ['application/dicom', 'dcm'],
            ]).get(copy.type);
            if (!extension) { URL.revokeObjectURL(url); return; }
            link.download = reference ? `${prefix}-${reference}.${extension}` : `${prefix}.${extension}`;
            link.click();
            window.setTimeout(() => URL.revokeObjectURL(url), 10000);
          } catch {
            pdf.textContent = 'Impossible de lire le fichier local';
          } finally {
            pdf.disabled = false;
          }
        });
      }
      if (section !== 'imaging' || hasExamImage !== true) continue;
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = 'Voir l’image';
      card.append(button);
      button.addEventListener('click', async () => {
        button.disabled = true;
        try {
          const image = await window.doclynOffline.examImage(patient.id, id);
          if (!card.isConnected || selectedPatientId !== patient.id || localPatientSection !== section) return;
          if (!image) {
            button.textContent = 'Copie de l’image indisponible';
            return;
          }
          const bytes = Uint8Array.from(atob(image.data), (character) => character.charCodeAt(0));
          const url = URL.createObjectURL(new Blob([bytes], { type: image.type }));
          const element = document.createElement('img');
          element.alt = 'Image de l’examen';
          const release = () => URL.revokeObjectURL(url);
          element.addEventListener('load', release, { once: true });
          element.addEventListener('error', release, { once: true });
          element.src = url;
          button.replaceWith(element);
        } catch {
          button.textContent = 'Impossible de lire l’image locale';
        }
      });
    }
  }).catch(() => {
    if (request === consultationRequest && selectedPatientId === patient.id && localPatientSection === section) {
      localPatientStatus.textContent = 'Impossible de lire la copie locale.';
    }
  });
}

function renderLocalConsultations(patient) {
  const request = ++consultationRequest;
  localPatientStatus.textContent = 'Chargement des consultations locales…';
  void window.doclynOffline.patientConsultations(patient.id).then((copy) => {
    if (request !== consultationRequest || selectedPatientId !== patient.id || localPatientSection !== 'consultations') return;
    localPatientStatus.textContent = copy
      ? 'Copie du ' + calendarDate.format(new Date(copy.savedAt)) + ' · Jusqu’à 100 consultations · Lecture seule'
      : 'Aucune copie locale des consultations disponible.';
    if (!copy) return;
    if (!copy.rows.length) {
      const empty = document.createElement('p');
      empty.textContent = 'Aucune consultation dans cette copie.';
      localPatientFields.append(empty);
      return;
    }
    for (const [createdAt, practitioner, status] of copy.rows) {
      const date = new Date(createdAt);
      addLocalPatientSection('Consultation', [
        ['Créée le', Number.isFinite(date.getTime()) ? calendarDate.format(date) : ''],
        ['Praticien', practitioner],
        ['Statut', { OPEN: 'Ouverte', COMPLETED: 'Terminée', CLOSED: 'Clôturée', CANCELLED: 'Annulée' }[status] ?? status],
      ]);
    }
  }).catch(() => {
    if (request === consultationRequest && selectedPatientId === patient.id && localPatientSection === 'consultations') {
      localPatientStatus.textContent = 'Impossible de lire la copie locale des consultations.';
    }
  });
}

function renderLocalPatient() {
  clearTimeout(patientHistoryExpiry);
  if (!selectedPatientId) return;
  const patient = patientIndex?.rows.find(({ id }) => id === selectedPatientId);
  if (!patient) {
    closeLocalPatient();
    return;
  }
  const clinical = patientSummary?.rows.find(({ id }) => id === patient.id);
  const stays = patientStays?.rows.filter(({ patientId }) => patientId === patient.id) ?? [];
  localPatientName.textContent = patient.name;
  localPatientReference.textContent = patient.medicalRecordNumber || 'N° de dossier non renseigné';
  for (const button of localPatientSections) {
    button.setAttribute('aria-pressed', String(button.dataset.section === localPatientSection));
  }
  localPatientFields.replaceChildren();
  patientDirectory.hidden = true;
  localPatientRecord.hidden = false;

  if (localPatientSection !== 'summary') {
    renderPatientHistory(patient, localPatientSection, stays);
    return;
  }

  localPatientStatus.textContent = clinical
    ? 'Synthèse locale du ' + calendarDate.format(new Date(patientSummary.generatedAt)) + ' · Lecture seule'
    : 'Identité locale · Aucune synthèse clinique disponible.';
  if (clinical) {
    const born = new Date(clinical.dateOfBirth ?? '');
    addLocalPatientSection('Synthèse clinique', [
      ['Date de naissance', Number.isFinite(born.getTime()) ? birthDate.format(born) : ''],
      ['Groupe sanguin', clinical.bloodGroup],
      ['Allergies', clinical.allergies?.join(', ')],
      ['Maladies chroniques', clinical.chronicConditions?.join(', ')],
    ]);
  }
  if (clinical && patientSummary.vitalsIncluded) {
    const latest = clinical.latestVitals;
    const recorded = new Date(latest?.recordedAt ?? '');
    const measures = Number.isFinite(recorded.getTime()) ? vitalInputs.flatMap((field) => {
      const value = latest.measurements?.[field.name];
      if (value == null || value === '' || !Number.isFinite(Number(value))) return [];
      return [[field.labels[0].textContent.trim(), Number(value).toLocaleString('fr', { maximumFractionDigits: 10 })]];
    }) : [];
    addLocalPatientSection('Dernières constantes infirmières', [
      ['Relevé', Number.isFinite(recorded.getTime()) ? calendarDate.format(recorded) : 'Aucun relevé disponible'],
      ...measures,
    ]);
  }
}

function renderPatients() {
  const signature = JSON.stringify([patientIndex, patientSummary, patientStays, patientSearch.value, patientPage]);
  if (signature === lastPatientList) return;
  lastPatientList = signature;
  restorePreparedPatient();
  renderLocalPatient();
  patientList.replaceChildren();
  if (!patientIndex) {
    patientPagination.hidden = true;
    patientSearch.disabled = true;
    patientStatus.textContent = 'Répertoire indisponible. Reconnectez-vous pour le mettre à jour.';
    return;
  }
  patientSearch.disabled = false;
  const query = patientSearch.value.trim().toLocaleLowerCase('fr');
  const rows = patientIndex.rows.filter(({ name, medicalRecordNumber }) =>
    `${name} ${medicalRecordNumber ?? ''}`.toLocaleLowerCase('fr').includes(query))
    .sort((left, right) => left.name.localeCompare(right.name, 'fr'));
  patientStatus.textContent = rows.length
    ? `${rows.length} patient(s)${patientIndex.truncated ? ' · Répertoire partiel' : ''}`
    : query ? 'Aucun résultat.' : 'Aucun patient affecté à ce compte.';
  const totalPages = Math.max(1, Math.ceil(rows.length / patientPageSize));
  patientPage = Math.min(patientPage, totalPages);
  patientPagination.hidden = totalPages <= 1;
  patientPrevious.disabled = patientPage === 1;
  patientNext.disabled = patientPage === totalPages;
  patientPageLabel.textContent = `Page ${patientPage} sur ${totalPages}`;
  const start = (patientPage - 1) * patientPageSize;
  for (const row of rows.slice(start, start + patientPageSize)) {
    const item = document.createElement('li');
    const reference = document.createElement('small');
    reference.textContent = row.medicalRecordNumber ?? '';
    const open = document.createElement('button');
    open.type = 'button';
    open.textContent = 'Ouvrir le dossier';
    open.setAttribute('aria-label', `Ouvrir le dossier de ${row.name}`);
    open.addEventListener('click', () => {
      selectedPatientId = row.id;
      void window.doclynOffline.openPatient?.(row.id).catch(() => {});
      localPatientSection = 'summary';
      renderLocalPatient();
      localPatientName.focus();
    });
    const label = document.createElement('span');
    label.textContent = row.name;
    item.append(label, reference, open);
    patientList.append(item);
  }
}

patientSearch.addEventListener('input', () => { patientPage = 1; renderPatients(); });
patientPrevious.addEventListener('click', () => { patientPage--; renderPatients(); });
patientNext.addEventListener('click', () => { patientPage++; renderPatients(); });
let message = '';

function render(state) {
  renderWorkspaceNavigation(state);
  renderTables(state);
  renderDrafts(state);
  renderRegistrations(state);
  renderServiceRequests(state);
  renderBookingOptions(state);
  renderBookings(state);
  renderNursing(state);
  renderCalendar(state);
  renderMessages(state);
  renderMessageHistory(state);
  renderAlerts(state);
  patients.hidden = !state.patientsEnabled;
  patientIndex = state.patientsEnabled ? state.patients : null;
  patientSummary = state.patientSummaryEnabled ? state.patientSummary : null;
  patientSummaryStatus.hidden = !state.patientSummaryEnabled;
  patientSummaryStatus.textContent = patientSummary
    ? 'Synthèse téléchargée le ' + calendarDate.format(new Date(patientSummary.generatedAt)) + '.'
    : 'Reconnectez-vous pour mettre à jour les synthèses cliniques.';
  patientStays = state.patientStaysEnabled ? state.patientStays : null;
  patientStaysStatus.hidden = !state.patientStaysEnabled;
  patientStaysStatus.textContent = patientStays
    ? (patientStays.rows.length ? 'Séjours téléchargés le ' : 'Aucun séjour en cours au téléchargement du ')
      + calendarDate.format(new Date(patientStays.generatedAt)) + '.'
    : 'Reconnectez-vous pour mettre à jour les séjours.';
  renderPatients();
  form.hidden = !state.available;
  retry.hidden = !state.hasSetup;
  status.textContent = message || (state.available
    ? state.issue || (state.online ? 'Connexion retrouvée. Les éléments en attente sont synchronisés automatiquement.' : 'Travail hors ligne. Les éléments en attente seront transmis dès la reconnexion.')
    : state.hasSetup ? 'Reconnectez votre compte Doclyn pour renouveler l’accès hors ligne.'
      : 'Connectez-vous à Doclyn une première fois pour préparer automatiquement les données du poste.');
  taskList.replaceChildren();
  const missing = (state.missingTaskCompletions ?? []).map(({ taskId, status }) => ({
    id: taskId, title: 'Tâche indisponible', completion: status,
  }));
  const items = [...state.pending, ...state.tasks, ...missing];
  for (const row of items) {
    const item = document.createElement('li');
    const label = document.createElement('span');
    label.textContent = row.title;
    if (row.scheduledAt && Number.isFinite(Date.parse(row.scheduledAt))) {
      const due = document.createElement('small');
      due.textContent = 'Échéance le ' + calendarDate.format(new Date(row.scheduledAt));
      label.append(document.createElement('br'), due);
    }
    const badge = document.createElement('small');
    badge.textContent = row.completion === 'failed' ? 'Statut à vérifier'
      : row.completion === 'pending' ? 'Terminée sur ce poste'
      : calendarTaskStates[row.status] ?? 'Sur le serveur';
    const actions = document.createElement('div');
    actions.className = 'offline-task-actions';
    actions.append(badge);
    if (row.canComplete || row.completion === 'failed') {
      const action = document.createElement('button');
      action.type = 'button';
      action.textContent = row.canComplete ? 'Terminer' : 'Retirer la modification';
      action.setAttribute('aria-label', action.textContent + ' · ' + row.title);
      action.addEventListener('click', async () => {
        action.disabled = true;
        try {
          const method = row.canComplete ? 'completeTask' : 'discardCompletion';
          message = '';
          render(await window.doclynOffline[method](row.id));
        } catch {
          message = 'La modification de la tâche est indisponible.';
          await read();
        }
      });
      actions.append(action);
    }
    item.append(label, actions);
    taskList.append(item);
  }
}

async function read() {
  try {
    render(await window.doclynOffline.read());
  } catch {
    render({ available: false, tasks: [], pending: [] });
    status.textContent = 'Le stockage local protégé est indisponible.';
  }
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const submit = form.querySelector('button');
  submit.disabled = true;
  try {
    const state = await window.doclynOffline.addTask({
      title: input.value,
      scheduledAt: taskDue.value ? new Date(taskDue.value).toISOString() : null,
    });
    input.value = '';
    taskDue.value = '';
    pendingForms.delete(form);
    message = '';
    render(state);
  } catch {
    message = 'Impossible d’enregistrer la tâche. Vérifiez le titre, l’échéance et l’accès hors ligne.';
    await read();
  } finally {
    submit.disabled = false;
  }
});
retry.addEventListener('click', async () => {
  retry.disabled = true;
  message = '';
  try {
    render(await window.doclynOffline.retry());
  } catch {
    message = 'Synchronisation indisponible.';
    await read();
  } finally {
    retry.disabled = false;
  }
});
void read();
setInterval(read, 3000);
