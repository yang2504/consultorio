import { useEffect, useRef, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, ClipboardList, Download, FileText, ImagePlus, Pencil, Plus, Printer, Search, Users } from 'lucide-react';
import { api } from './api.js';
import { Dialog, EntryForm } from './Forms.jsx';
import { PdfAttachment, StudyImages } from './StudyImages.jsx';
import { PrescriptionText } from './Prescription.jsx';
import { clinicDay, longDate, matchesPatient, patientAge, roles, specialties, statuses, visitLabel, visitTypes } from './clinic.js';

const pageSize = 10;

function paginate(rows, requestedPage) {
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
  const page = Math.min(requestedPage, pageCount);
  return { page, pageCount, rows: rows.slice((page - 1) * pageSize, page * pageSize) };
}

function Pagination({ label, page, pageCount, change, start }) {
  if (pageCount < 2) return null;
  function go(nextPage) {
    change(nextPage);
    requestAnimationFrame(() => {
      start.current?.focus({ preventScroll: true });
      start.current?.scrollIntoView({ block: 'start' });
    });
  }
  return <nav className="pagination" aria-label={label}>
    <button type="button" className="secondary" disabled={page === 1} onClick={() => go(page - 1)}><ChevronLeft size={16} /> Anterior</button>
    <span role="status">Página {page} de {pageCount}</span>
    <button type="button" className="secondary" disabled={page === pageCount} onClick={() => go(page + 1)}>Siguiente <ChevronRight size={16} /></button>
  </nav>;
}

export function PageHeader({ title, description, action }) {
  return <div className="page-heading"><div><h2>{title}</h2><p>{description}</p></div>{action}</div>;
}

function SearchBox({ value, change, placeholder }) {
  return <label className="search"><Search size={18} /><input aria-label={placeholder} placeholder={placeholder} type="search" value={value} onChange={event => change(event.target.value)} /></label>;
}

export function PatientList({ patients, history, open, add, edit }) {
  const [query, setQuery] = useState('');
  const [requestedPage, setPage] = useState(1);
  const listStart = useRef(null);
  const filter = query.trim();
  const matches = patients.filter(p => matchesPatient(p, query));
  const { page, pageCount, rows } = paginate(matches, requestedPage);
  return <section className="page panel">
    <PageHeader title={history ? 'Historial médico' : 'Pacientes'} description={history ? 'Busca un paciente para abrir su expediente.' : 'Registro y datos de contacto de los pacientes.'}
      action={!history && <button className="primary" onClick={add}><Plus size={18} /> Nuevo paciente</button>} />
    <SearchBox value={query} change={value => { setQuery(value); setPage(1); }} placeholder="Buscar por carnet, nombre o apellido" />
    <div className="table-scroll pagination-start" ref={listStart} tabIndex={-1}><table><thead><tr><th>Paciente</th><th>Carnet</th><th>Edad registrada</th><th>Teléfono</th><th>Acciones</th></tr></thead>
      <tbody>{rows.map(p => <tr key={p.id}><td><strong>{p.name}</strong></td><td>{p.document}</td><td>{patientAge(p)} años{p.age_recorded && <small>{longDate(p.age_recorded)}</small>}</td><td>{p.phone || '—'}</td>
        <td className="table-actions">{open && <button className="text-button" onClick={() => open(p.id)}>Expediente</button>}{!history && <button className="text-button" onClick={() => edit(p)}>Editar</button>}</td></tr>)}</tbody></table>
    {!matches.length && <p className="empty">{filter ? 'No se encontraron pacientes.' : 'Aún no hay pacientes registrados.'}</p>}</div>
    <Pagination label={history ? 'Páginas de expedientes' : 'Páginas de pacientes'} page={page} pageCount={pageCount} change={setPage} start={listStart} />
  </section>;
}

export function AppointmentList({ appointments, specialty, canSchedule, open, add }) {
  const [status, setStatus] = useState('');
  const [query, setQuery] = useState('');
  const [day, setDay] = useState('');
  const [visit, setVisit] = useState('');
  const meta = specialties[specialty];
  const rows = appointments.filter(a => (!specialty || a.specialty === specialty) && (!status || a.status === status)
    && (!visit || a.visit_type === visit) && (!day || a.day === day) && matchesPatient(a, query));
  return <section className="page panel">
    <PageHeader title={meta?.name ?? 'Citas'} description={meta?.description ?? 'Citas por fecha y estado de atención.'}
      action={canSchedule && <button className="primary" onClick={add}><Plus size={18} /> Nueva cita</button>} />
    <div className="filters"><SearchBox value={query} change={setQuery} placeholder="Buscar por carnet, nombre o apellido" />
      <select aria-label="Filtrar tipo de consulta" value={visit} onChange={e => setVisit(e.target.value)}><option value="">Todas las consultas</option>{Object.entries(visitTypes).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select>
      <select aria-label="Filtrar por estado" value={status} onChange={e => setStatus(e.target.value)}><option value="">Todos los estados</option>{Object.entries(statuses).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select>
      <input type="date" aria-label="Filtrar por fecha" value={day} onChange={e => setDay(e.target.value)} /></div>
    <div className="table-scroll"><table><thead><tr><th>Fecha</th><th>Paciente</th><th>Consulta</th><th>Estado</th><th>Acciones</th></tr></thead>
      <tbody>{rows.map(a => <tr key={a.id}><td><strong>{longDate(a.day)}</strong></td><td>{a.patient}<small>CI {a.patient_document}</small></td><td>{visitLabel(a)}{a.specialty !== 'consulta' && <small>{specialties[a.specialty].name}</small>}</td>
        <td><span className={'status ' + a.status}>{statuses[a.status]}</span></td><td><button className="text-button" onClick={() => open(a)}>Ver cita</button></td></tr>)}</tbody></table>
      {!rows.length && <p className="empty">No hay citas para los filtros seleccionados.</p>}</div>
  </section>;
}

const recordTime = value => new Date(value).toLocaleString('es-BO', { timeZone: 'America/La_Paz' });

export function History({ data, back, add, addImages, print, refresh }) {
  const [day, setDay] = useState('');
  const [requestedPage, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState(null);
  const [mode, setMode] = useState('detail');
  const listStart = useRef(null);
  if (!data) return <section className="page panel" aria-busy="true"><p className="empty">Cargando expediente…</p></section>;
  const { patient, entries, appointments } = data;
  const selected = entries.find(entry => entry.id === selectedId);
  const shown = entries.filter(entry => !entry.history_entry_id && (!day || clinicDay(entry.created_at) === day));
  const studies = entries.filter(entry => !day || clinicDay(entry.created_at) === day ||
    (entry.history_created_at && clinicDay(entry.history_created_at) === day));
  const attachedStudies = selected ? entries.filter(entry => entry.history_entry_id === selected.id) : [];
  const { page, pageCount, rows } = paginate(shown, requestedPage);
  const changeDay = value => { setDay(value); setPage(1); };
  const showEntry = id => { setSelectedId(id); setMode('detail'); };
  const printEntry = (person, entry, prescription = true) => { setSelectedId(null); print(person, entry, prescription); };
  return <section className="page panel">
    <button className="text-button back" onClick={back}><ChevronLeft size={17} /> Volver a expedientes</button>
    <PageHeader title={patient.name} description={'CI ' + patient.document + ' · ' + patientAge(patient) + ' años'}
      action={<button className="primary" onClick={add}><Plus size={18} /> Nuevo registro</button>} />
    <div className="consultation-breakdown" aria-label="Desglose de consultas">
      {Object.entries(visitTypes).map(([id, name]) => <span key={id}><strong>{entries.filter(entry => entry.kind === 'Consulta' && entry.visit_type === id).length}</strong> {name}</span>)}
      <span><strong>{entries.filter(e => ['Consulta', 'Diagnóstico'].includes(e.kind) || e.diagnosis).length}</strong> Registros con diagnóstico</span>
    </div>
    <div className="filters history-date-filter"><label>Fecha de registro <input type="date" value={day} onChange={e => changeDay(e.target.value)} /></label>
      {day && <button className="secondary" type="button" onClick={() => changeDay('')}>Ver todas las fechas</button>}
    </div>
    <section className="history-list">
      <h3 className="pagination-start" ref={listStart} tabIndex={-1}>Historial médico</h3>
      {rows.length > 0 && <ul className="history-cards">{rows.map(entry => <li key={entry.id}>
        <button type="button" className="history-card" aria-haspopup="dialog" onClick={() => showEntry(entry.id)}>
          <span className="history-card-date"><CalendarDays size={16} /><time dateTime={entry.created_at}>{longDate(clinicDay(entry.created_at))}</time></span>
          <strong>{entry.title}</strong>
          <small>{new Date(entry.created_at).toLocaleTimeString('es-BO', { timeZone: 'America/La_Paz', hour: 'numeric', minute: '2-digit' })} · {entry.kind === 'Consulta' && entry.visit_type ? visitLabel(entry) : entry.kind}{entry.prescription && ' · Incluye receta'}</small>
          <ChevronRight size={18} className="history-card-arrow" />
        </button>
      </li>)}</ul>}
      {!shown.length && <p className="empty">{day ? 'No hay registros en esta fecha.' : 'Aún no hay registros en este expediente.'}</p>}
    </section>
    <Pagination label="Páginas del historial clínico" page={page} pageCount={pageCount} change={setPage} start={listStart} />
    <details className="secondary-options"><summary>Imágenes y estudios adjuntos</summary>
      <StudyImages entries={studies} add={addImages} filtered={Boolean(day)} openHistory={showEntry} />
    </details>
    {selected && <Dialog key={mode} className="clinical-history-dialog"
      title={mode === 'edit' ? 'Editar historial médico' : mode === 'attach' ? 'Adjuntar estudio al historial' : selected.title}
      close={() => setSelectedId(null)} back={mode !== 'detail' && (() => setMode('detail'))} backLabel="Volver al detalle">
      {mode === 'detail' ? <article className="clinical-entry clinical-detail">
        <div className="clinical-detail-meta">
          <strong>{patient.name}</strong>
          <small>{recordTime(selected.created_at)} · {selected.author}</small>
          {selected.updated_at && <small>Actualizado el {recordTime(selected.updated_at)}</small>}
        </div>
        <span className="status confirmada">{selected.kind === 'Consulta' && selected.visit_type ? visitLabel(selected) : selected.kind}</span>
        {selected.specialty && <small>{specialties[selected.specialty].name}</small>}
        {selected.kind !== 'Resultado' && <div className="row-actions">
          <button type="button" className="primary" onClick={() => setMode('edit')}><Pencil size={16} /> Editar historial</button>
          <button type="button" className="secondary" onClick={() => setMode('attach')}><ImagePlus size={16} /> Adjuntar estudio</button>
        </div>}
        {selected.body && <section className="clinical-detail-block"><h3>{selected.kind === 'Resultado' ? 'Observaciones' : 'Historial médico'}</h3><p>{selected.body}</p></section>}
        {selected.diagnosis && selected.diagnosis !== selected.title && <div className="clinical-diagnosis"><strong>Diagnóstico previo</strong><p>{selected.diagnosis}</p></div>}
        {selected.kind === 'Informe' && <button className="text-button" onClick={() => printEntry(patient, selected, false)}><FileText size={16} /> Imprimir / PDF</button>}
        {selected.prescription && <section className="history-prescription">
          <div className="entry-heading"><h4>Receta médica</h4>
            <button className="text-button" onClick={() => printEntry(patient, selected)}><Printer size={16} /> Imprimir receta</button>
          </div>
          <PrescriptionText prescription={selected.prescription} />
        </section>}
        {(selected.attachments.length > 0 || attachedStudies.length > 0) && <section className="clinical-detail-block">
          <h3>Imágenes y estudios adjuntos</h3>
          {[...(selected.attachments.length ? [selected] : []), ...attachedStudies].map(study => <div className="history-study" key={study.id}>
            {study.id !== selected.id && <><strong>{study.title}</strong>
              <small>{[study.study_day && 'Estudio del ' + longDate(study.study_day),
                study.appointment_day && 'Cita del ' + longDate(study.appointment_day),
                'Cargado el ' + recordTime(study.created_at)].filter(Boolean).join(' · ')}</small>
              {study.body && <p>{study.body}</p>}
            </>}
            <div className="study-thumbnails">{study.attachments.map(file => file.mime === 'application/pdf'
              ? <PdfAttachment key={file.id} file={file} /> : <a className="history-study-file" key={file.id}
              href={'/api/attachments/' + file.id} target="_blank" rel="noreferrer">
              <img src={'/api/attachments/' + file.id} alt="" loading="lazy" /><span>{file.name}</span>
            </a>)}</div>
          </div>)}
        </section>}
      </article> : <EntryForm patientId={patient.id} patientName={patient.name} appointments={appointments}
        entry={mode === 'edit' ? selected : undefined} reference={mode === 'attach' ? selected : undefined}
        imaging={mode === 'attach'} printPrescription={printEntry} done={async () => { await refresh(); setMode('detail'); }} />}
    </Dialog>}
  </section>;
}

export function Reports({ data }) {
  const [month, setMonth] = useState('');
  const appointments = data.appointments.filter(a => !month || a.day.startsWith(month));
  const completed = appointments.filter(a => a.status === 'completada');
  return <section className="page panel">
    <PageHeader title="Reportes" description="Consultas y seguimiento del consultorio." action={<input type="month" aria-label="Mes del reporte" value={month} onChange={e => setMonth(e.target.value)} />} />
    <div className="metrics">{[[CalendarDays, 'Citas registradas', appointments.length], [ClipboardList, 'Atenciones completadas', completed.length], [Users, 'Pacientes registrados', data.patients.length]].map(([Icon, label, value]) => <div key={label}><Icon size={22} /><strong>{value}</strong><small>{label}</small></div>)}</div>
    <div className="table-scroll"><table><thead><tr><th>Tipo de consulta</th><th>Citas</th><th>Completadas</th><th>Canceladas</th></tr></thead><tbody>
      {Object.entries({ ...visitTypes, sin_tipo: 'Sin clasificación anterior' }).map(([id, name]) => {
        const rows = appointments.filter(a => (a.visit_type ?? 'sin_tipo') === id);
        return <tr key={id}><td>{name}</td><td>{rows.length}</td><td>{rows.filter(a => a.status === 'completada').length}</td><td>{rows.filter(a => a.status === 'cancelada').length}</td></tr>;
      })}</tbody></table></div>
    <details className="secondary-options"><summary>Desglose por especialidad</summary><div className="table-scroll"><table><thead><tr><th>Especialidad</th><th>Citas</th><th>Completadas</th><th>Canceladas</th></tr></thead>
      <tbody>{Object.entries(specialties).map(([id, item]) => {
        const matches = appointments.filter(a => a.specialty === id);
        return <tr key={id}><td>{item.name}</td><td>{matches.length}</td><td>{matches.filter(a => a.status === 'completada').length}</td><td>{matches.filter(a => a.status === 'cancelada').length}</td></tr>;
      })}</tbody></table></div></details>
  </section>;
}

export function Settings({ revision, add }) {
  const [data, setData] = useState({ staff: [], audit: [] });
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    Promise.all([api('/staff'), api('/audit')]).then(([staff, audit]) => {
      if (active) setData({ staff, audit });
    }).catch(error => { if (active) setMessage(error.message); });
    return () => { active = false; };
  }, [revision]);
  async function backup() {
    setBusy(true);
    setMessage('');
    try {
      const file = await api('/backup', { method: 'POST', download: true });
      const url = URL.createObjectURL(file);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'consultorio-' + new Date().toISOString().slice(0, 10) + '.sqlite';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      const audit = await api('/audit');
      setData(current => ({ ...current, audit }));
      setMessage('Copia de seguridad generada.');
    } catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  }
  return <section className="page panel">
    <PageHeader title="Configuración" description="Personal, auditoría y copias de seguridad."
      action={<div className="row-actions"><button className="secondary" onClick={backup} disabled={busy}><Download size={18} /> Copia de seguridad</button><button className="primary" onClick={add}><Plus size={18} /> Nuevo usuario</button></div>} />
    {message && <p role="status">{message}</p>}
    <h3>Personal</h3>
    <div className="table-scroll"><table><thead><tr><th>Nombre</th><th>Usuario</th><th>Perfil</th></tr></thead><tbody>{data.staff.map(person => <tr key={person.id}><td>{person.name}</td><td>{person.username}</td><td>{roles[person.role]}</td></tr>)}</tbody></table></div>
    <h3>Actividad reciente</h3>
    <div className="table-scroll"><table><thead><tr><th>Fecha</th><th>Usuario</th><th>Acción</th><th>Registro</th></tr></thead><tbody>{data.audit.map(item => <tr key={item.id}><td>{new Date(item.created_at).toLocaleString('es-BO', { timeZone: 'America/La_Paz' })}</td><td>{item.name}</td><td>{item.action.replaceAll('_', ' ')}</td><td>{item.entity_id ?? '—'}</td></tr>)}</tbody></table></div>
  </section>;
}
