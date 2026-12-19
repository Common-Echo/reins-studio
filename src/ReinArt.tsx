const raccoonImage = `${import.meta.env.BASE_URL}rein-raccoon.png`;

export function ReinRaccoon({ className = 'raccoon-art', decorative = false }: { className?: string; decorative?: boolean }) {
  return decorative
    ? <img className={className} src={raccoonImage} alt="" aria-hidden="true" draggable={false}/>
    : <img className={className} src={raccoonImage} alt="Singing raccoon in a pink hoodie holding a microphone" draggable={false}/>;
}
