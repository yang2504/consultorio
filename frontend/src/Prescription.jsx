export function PrescriptionText({ prescription }) {
  return <div className="prescription-text">
    {prescription.medications.length > 0 && <ol>
      {prescription.medications.map((item, index) => <li key={index}>
        <strong>{item.name}</strong>
        <p>Dosis: {item.dose} · Frecuencia: {item.frequency}</p>
        {(item.route || item.duration) && <p>{[item.route && 'Vía: ' + item.route, item.duration && 'Duración: ' + item.duration].filter(Boolean).join(' · ')}</p>}
      </li>)}
    </ol>}
    {prescription.instructions && <div><strong>Indicaciones</strong><p>{prescription.instructions}</p></div>}
  </div>;
}
