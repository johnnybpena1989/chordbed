export type InstrumentDef = {
  id: string;
  label: string;
  kit: "FluidR3_GM";
  blurb: string;
  sustain: boolean;
};

export const INSTRUMENTS: InstrumentDef[] = [
  {
    id: "acoustic_grand_piano",
    label: "Grand piano",
    kit: "FluidR3_GM",
    blurb: "FluidR3 acoustic grand",
    sustain: false,
  },
  {
    id: "electric_piano_1",
    label: "Electric piano",
    kit: "FluidR3_GM",
    blurb: "FluidR3 Rhodes-style",
    sustain: false,
  },
  {
    id: "drawbar_organ",
    label: "Drawbar organ",
    kit: "FluidR3_GM",
    blurb: "FluidR3 Hammond-style",
    sustain: true,
  },
  {
    id: "acoustic_guitar_nylon",
    label: "Nylon guitar",
    kit: "FluidR3_GM",
    blurb: "FluidR3 classical guitar",
    sustain: false,
  },
  {
    id: "string_ensemble_1",
    label: "String ensemble",
    kit: "FluidR3_GM",
    blurb: "FluidR3 orchestra strings",
    sustain: true,
  },
  {
    id: "choir_aahs",
    label: "Choir",
    kit: "FluidR3_GM",
    blurb: "FluidR3 choir aahs",
    sustain: true,
  },
  {
    id: "pad_2_warm",
    label: "Warm pad",
    kit: "FluidR3_GM",
    blurb: "FluidR3 synth pad",
    sustain: true,
  },
];

export const FALLBACK_INSTRUMENT = "acoustic_grand_piano";

export function sampleDir(id: string): string {
  return `/soundfonts/${id}`;
}

export function instrumentById(id: string): InstrumentDef {
  return INSTRUMENTS.find((i) => i.id === id) ?? INSTRUMENTS[0]!;
}
