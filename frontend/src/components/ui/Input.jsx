export default function Input({ label, error, hint, id, ...props }) {
  const helpId = `${id}-help`;
  const help = error || hint;
  return (
    <div className="field">
      {label && (
        <label htmlFor={id} className="field__label">
          {label}
        </label>
      )}
      <input
        id={id}
        name={id}
        className="field__input"
        aria-invalid={error ? 'true' : undefined}
        aria-describedby={help ? helpId : undefined}
        {...props}
      />
      <p id={helpId} className={`field__help${error ? '' : ' field__help--hint'}`}>
        {help}
      </p>
    </div>
  );
}
