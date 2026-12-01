import { Composition } from "remotion";
import { FPS, HowTo, totalFrames } from "./HowTo";

export const RemotionRoot: React.FC = () => {
  return (
    <>
      <Composition
        id="HowToLao"
        component={HowTo}
        durationInFrames={totalFrames}
        fps={FPS}
        width={1080}
        height={1920}
      />
    </>
  );
};
