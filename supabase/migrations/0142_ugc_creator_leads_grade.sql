-- Creators tab: a grade from watching the creator's videos (talks to camera, uses a
-- GLP-1, fits the audience). X = outside the US. Null grade with a reason = could not
-- be graded. Written by DreamMe\Claude tools\glp1-ig-creators\load_grades.py.
alter table public.ugc_creator_leads
  add column if not exists grade text
    check (grade in ('A','A-','B+','B','B-','C+','C','C-','D','X')),
  add column if not exists grade_reason text;
