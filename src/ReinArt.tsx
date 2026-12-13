const raccoonImage = `${import.meta.env.BASE_URL}rein-raccoon.png`;

export function ReinRaccoon() {
  return <img className="raccoon-art" src={raccoonImage} alt="Singing raccoon in a pink hoodie holding a microphone" draggable={false}/>;
}