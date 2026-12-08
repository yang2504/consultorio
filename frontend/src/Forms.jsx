import { useEffect, useId, useRef, useState } from 'react';
import { ChevronLeft, Printer, X } from 'lucide-react';
import { api } from './api.js';
import { clinicDay, longDate, matchesPatient, nextStatus, patientAge, roles, specialties, statuses, today, visitLabel } from './clinic.js';
import { DatePicker } from './DatePicker.jsx';
import { AttachmentUpload, readAttachment } from './ImageUpload.jsx';
import { PrescriptionText } from './Prescription.jsx';

export function Dialog({ title, children, close, back, className, backLabel = 'Volver a la agenda del día' }) {
  const ref = useRef(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog ref={ref} className={className} onCancel={event => { event.preventDefault(); close(); }} aria-labelledby={titleId}>
    <header className="dialog-header"><h2 id={titleId}>{title}</h2><button className="icon-button" aria-label="Cerrar" onClick={close}><X size={20} /></button></header>
    {back && <button type="button" className="text-button dialog-back" onClick={back}><ChevronLeft size={17} /> {backLabel}</button>}
    {children}
  </dialog>;
}

export function Form({ children, save, label = 'Guardar', className = '', disabled = false, alternate }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  async function submit(event) {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    setError('');
    setPending(true);
    try {
      await save(values, event.nativeEvent.submitter?.value === 'alternate');
    } catch (error) {
      setError(error.message);
    } finally {
      setPending(false);
    }
  }
  return <form className={'form ' + className} onSubmit={submit}>
    <fieldset disabled={pending}>{children}</fieldset>
    {error && <p role="alert" className="error">{error}</p>}
    {alternate ? <div className="row-actions form-submit">
      <button type="submit" className="primary" disabled={pending || disabled}>{pending ? 'Guardando…' : label}</button>
      <button type="submit" className="secondary" value="alternate" disabled={pending || disabled}>{alternate}</button>
    </div> : <button className="primary form-submit" disabled={pending || disabled}>{pending ? 'Guardando…' : label}</button>}
  </form>;
}

export function PatientForm({ patient, done, startHistory }) {
  return <Form label={startHistory ? 'Guardar y llenar historial' : 'Guardar'} alternate={startHistory && 'Solo guardar'} save={async (body, onlySave) => {
    const result = await api('/patients' + (patient ? '/' + patient.id : ''), { method: patient ? 'PUT' : 'POST', body });
    if (startHistory && !onlySave) startHistory(result.id);
    else await done(result.id);
  }}>
    <label>Nombre completo<input name="name" defaultValue={patient?.name} required maxLength={150} autoFocus /></label>
    <div className="form-row">
      <label>Carnet de identidad<input name="document" defaultValue={patient?.document} required maxLength={40} /></label>
      <label>Edad (años)<input type="number" name="age" defaultValue={patient ? patientAge(patient) : ''} min="0" max="130" required /></label>
    </div>
    <label>Teléfono<input name="phone" type="tel" defaultValue={patient?.phone} maxLength={50} /></label>
  </Form>;
}

export function AppointmentForm({ item, day, specialty, data, done, patientCreated }) {
  const [registering, setRegistering] = useState(false);
  const [query, setQuery] = useState('');
  const [draft, setDraft] = useState(() => ({
    patientId: item?.patient_id ?? '',
    technicianId: item?.technician_id ?? '', specialty: item?.specialty ?? specialty ?? 'consulta', day: item?.day ?? day ?? today()
  }));
  const set = (key, value) => setDraft(current => ({ ...current, [key]: value }));
  const bind = name => ({ name, value: draft[name], onChange: event => set(name, event.target.value) });
  const missing = !draft.patientId || !draft.specialty;
  function selectPatient(id) {
    set('patientId', id);
    setQuery('');
  }
  if (registering) return <div className="inline-patient">
    <button type="button" className="text-button" onClick={() => setRegistering(false)}><ChevronLeft size={16} /> Volver a la cita</button>
    <h3>Nuevo paciente</h3>
    <PatientForm done={async id => {
      await patientCreated();
      selectPatient(id);
      setRegistering(false);
    }} />
  </div>;
  const selectedPatient = data.patients.find(p => p.id === Number(draft.patientId));
  const results = data.patients.filter(p => matchesPatient(p, query));
  return <Form save={async body => {
    body = { ...body, ...draft };
    await api('/appointments' + (item ? '/' + item.id : ''), { method: item ? 'PUT' : 'POST', body });
    await done();
  }} label={item ? 'Guardar cambios' : 'Programar cita'} disabled={missing}>
    {item ? <p className="muted">{item.patient} · {visitLabel(item)}</p> :
      <div className="patient-picker">
        <div className="patient-picker-heading"><strong>Paciente</strong><button type="button" className="text-button" onClick={() => setRegistering(true)}>+ Nuevo paciente</button></div>
        {selectedPatient && <div className="patient-selected"><span><strong>{selectedPatient.name}</strong><small>CI {selectedPatient.document} · {patientAge(selectedPatient)} años</small></span><button type="button" className="text-button" onClick={() => set('patientId', '')}>Cambiar</button></div>}
        {!selectedPatient && <><label>Buscar por carnet, nombre o apellido<input type="search" value={query} onChange={e => setQuery(e.target.value)} autoComplete="off" /></label>
          <ul className="patient-results" aria-label="Pacientes encontrados">{results.slice(0, 20).map(p => <li key={p.id}>
            <button type="button" onClick={() => selectPatient(p.id)}><strong>{p.name}</strong><small>CI {p.document} · {patientAge(p)} años</small></button>
          </li>)}</ul>
          <small className="muted" aria-live="polite">{results.length ? results.length + ' pacientes encontrados' : 'Sin coincidencias. Puedes registrar un nuevo paciente.'}</small>
        </>}
      </div>}
    {(!item || data.technicians.length > 0) && <details className="secondary-options"><summary>Especialidad y opciones de atención</summary>
      {!item && <label>Especialidad<select {...bind('specialty')} required><option value="" disabled>Selecciona una especialidad</option>{Object.entries(specialties).map(([id, kind]) => <option key={id} value={id}>{kind.name}</option>)}</select></label>}
    {data.technicians.length > 0 && <label>Técnico asignado<select {...bind('technicianId')}><option value="">Sin asignar</option>{data.technicians.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</select></label>}
    </details>}
    <DatePicker value={draft.day} onChange={day => set('day', day)} />
    <p className="muted">Fecha seleccionada · {longDate(draft.day)}</p>
  </Form>;
}

export function AppointmentDetails({ item, user, done, edit, history, result, upload }) {
  const options = nextStatus[item.status];
  return <div className="appointment-detail">
    <div className="detail-pairs">
      <div><small>Paciente</small><strong>{item.patient}</strong></div>
      <div><small>Tipo de consulta</small><strong>{visitLabel(item)}</strong></div>
      <div><small>Fecha</small><strong>{longDate(item.day)}</strong></div>
      {item.technician && <div><small>Técnico asignado</small><strong>{item.technician}</strong></div>}
    </div>
    <span className={'status ' + item.status}>{statuses[item.status]}</span>
    <div className="row-actions">
      {history && <button className="secondary" onClick={history}>Historial médico</button>}
      {history && <button className="primary" onClick={result}>Registrar atención</button>}
      {upload && <button className="secondary" onClick={upload}>Cargar archivos</button>}
      {user.role === 'tecnico' && <button className="primary" onClick={result}>Registrar resultado</button>}
      {user.role !== 'tecnico' && ['pendiente', 'confirmada'].includes(item.status) && <button className="secondary" onClick={edit}>Reprogramar</button>}
    </div>
    {user.role !== 'tecnico' && options.length > 0 && <Form label="Actualizar estado" save={async body => {
      await api('/appointments/' + item.id + '/status', { method: 'PATCH', body });
      await done();
    }}>
      <label>Nuevo estado<select name="status" required defaultValue=""><option value="" disabled>Selecciona un estado</option>{options.map(status => <option value={status} key={status}>{statuses[status]}</option>)}</select></label>
    </Form>}
  </div>;
}

export function EntryForm({ patientId, patientName, appointments, item, technician, imaging, specialty, done, printPrescription,
  entry, reference, historyEntries = [] }) {
  const [files, setFiles] = useState([]);
  const [linkedId, setLinkedId] = useState('');
  const [referenceId, setReferenceId] = useState('');
  const [prescription, setPrescription] = useState(entry?.prescription?.instructions ?? '');
  const medications = entry?.prescription?.medications ?? [];
  const hasPrescription = Boolean(prescription.trim() || medications.length);
  const attaching = imaging || files.length > 0;
  const historyOptions = historyEntries.filter(record => record.kind !== 'Resultado');
  const historyReference = reference ?? historyOptions.find(record => record.id === Number(referenceId));
  const options = appointments.filter(a => (!specialty || a.specialty === specialty) && a.status !== 'cancelada');
  const linked = historyReference ? appointments.find(a => a.id === historyReference.appointment_id)
    : item ?? options.find(a => a.id === Number(linkedId));
  const studyFields = attaching && (!linked || historyReference);
  return <Form label={imaging ? 'Guardar archivos' : entry ? 'Guardar cambios' : 'Guardar registro'}
    alternate={hasPrescription && <><Printer size={16} /> Guardar e imprimir receta</>}
    disabled={imaging && !files.length} save={async (body, print) => {
    body.patientId = patientId;
    body.images = await Promise.all(files.map(readAttachment));
    if (historyReference) body.historyEntryId = historyReference.id;
    else body.appointmentId = linked?.id;
    if (imaging) body.imaging = true;
    body.kind = technician || imaging ? 'Resultado' : 'Consulta';
    if (hasPrescription) body.prescription = { medications, instructions: prescription };
    else if (entry) body.prescription = null;
    if (entry) body.version = entry.updated_at ?? entry.created_at;
    const result = await api('/entries' + (entry ? '/' + entry.id : ''), { method: entry ? 'PUT' : 'POST', body });
    await done();
    if (print && result.entry) printPrescription(result.patient, result.entry);
  }}>
    {!attaching && (item || patientName) && <p className="muted">{item ? item.patient + ' · ' + visitLabel(item) + ' · ' + longDate(item.day) : patientName}</p>}
    {imaging && !item && !reference && historyOptions.length > 0 && <label>Historial de referencia (opcional)
      <select value={referenceId} onChange={event => setReferenceId(event.target.value)}>
        <option value="">Sin historial de referencia</option>
        {historyOptions.map(record => <option key={record.id} value={record.id}>{longDate(clinicDay(record.created_at))} · {record.title}</option>)}
      </select>
    </label>}
    {!entry && !item && !historyReference && options.length > 0 && <label>Cita vinculada (opcional)<select value={linkedId} onChange={event => setLinkedId(event.target.value)}>
      <option value="">Sin cita vinculada</option>
      {options.map(a => <option key={a.id} value={a.id}>{visitLabel(a)} · {longDate(a.day)} · {specialties[a.specialty].name}</option>)}</select></label>}
    {attaching && <div className="date-summary">
      <small>Paciente</small><strong>{item?.patient ?? patientName}</strong>
      {historyReference && <small>Historial del {longDate(clinicDay(historyReference.created_at))} · {historyReference.title}</small>}
      {linked && <small>{specialties[linked.specialty].name} · {longDate(linked.day)}</small>}
    </div>}
    <label>{imaging ? 'Nombre del estudio' : technician ? 'Nombre del resultado' : 'Diagnóstico'}
      <input name="title" defaultValue={entry?.title} placeholder={imaging ? 'Ej. Radiografía de tórax' : undefined} required maxLength={150} />
    </label>
    {studyFields && <div className="form-row">
      <label>Tipo de estudio<select name="specialty" defaultValue={specialty && specialty !== 'consulta' ? specialty : ''}>
        <option value="">Sin clasificar</option>
        {Object.entries(specialties).filter(([id]) => id !== 'consulta').map(([id, kind]) => <option key={id} value={id}>{kind.name}</option>)}
      </select></label>
      <label>Fecha del estudio (opcional)<input name="studyDate" type="date" /></label>
    </div>}
    <label>{imaging ? 'Observaciones (opcional)' : technician ? 'Resultado' : 'Historial médico'}
      <textarea name="body" defaultValue={entry?.body} rows={imaging ? 2 : 6} maxLength={12000} required={!imaging && !hasPrescription && (!entry || Boolean(entry.body))} />
    </label>
    {medications.length > 0 && <PrescriptionText prescription={{ medications }} />}
    {!imaging && !technician && <label className="prescription-fields">Receta médica (opcional)
      <textarea value={prescription} onChange={event => setPrescription(event.target.value)} rows={4} maxLength={4000}
        placeholder="Escribe el medicamento, la dosis y las indicaciones. Puedes usar una línea por medicamento." />
    </label>}
    {!entry && (imaging || item || options.length > 0) && <AttachmentUpload files={files} onChange={setFiles} required={imaging} />}
  </Form>;
}

export function StaffForm({ done }) {
  return <Form save={async body => { await api('/staff', { method: 'POST', body }); await done(); }}>
    <label>Nombre completo<input name="name" required maxLength={120} /></label>
    <div className="form-row">
      <label>Usuario<input name="username" autoComplete="off" required minLength={3} maxLength={60} pattern="[a-zA-Z0-9._\-]{3,60}" /></label>
      <label>Perfil<select name="role" defaultValue="recepcion"><option value="recepcion">{roles.recepcion}</option><option value="administrador">{roles.administrador}</option></select></label>
    </div>
    <label>Contraseña inicial<input name="password" type="password" required minLength={8} maxLength={128} autoComplete="new-password" /></label>
  </Form>;
}
