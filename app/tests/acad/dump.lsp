; Writes what AutoCAD itself measures for every object, one tab-separated line each.
; type, handle, space, layer, length, area, measurement, displayed dimension text, extra
(defun ax-num (v) (if (numberp v) (rtos (float v) 1 14) ""))
(vl-load-com)
(defun ax-try (f a / r) (setq r (vl-catch-all-apply f a)) (if (vl-catch-all-error-p r) nil r))
(defun ax-len (e) (vlax-curve-getDistAtParam e (vlax-curve-getEndParam e)))
; a hatch is not a curve: the AREA command measures it
(defun ax-area (e) (if (= "HATCH" (cdr (assoc 0 (entget e)))) (progn (command "_.AREA" "_O" e) (getvar "AREA")) (vlax-curve-getArea e)))
(defun ax-text (b / e d s) (setq s "")
  (if (and b (setq e (tblobjname "BLOCK" b)))
    (while (setq e (entnext e)) (setq d (entget e))
      (if (member (cdr (assoc 0 d)) '("MTEXT" "TEXT")) (setq s (strcat s (cdr (assoc 1 d)))))))
  s)
; height and insertion point of the first label in a dimension's block
(defun ax-label (b / e d r)
  (if (and b (setq e (tblobjname "BLOCK" b)))
    (while (and (not r) (setq e (entnext e))) (setq d (entget e))
      (if (= (cdr (assoc 0 d)) "MTEXT") (setq r (strcat (ax-num (cdr (assoc 40 d))) "\t" (ax-pt (cdr (assoc 10 d))))))))
  (if r r "\t"))
; makes AutoCAD draw every dimension again from its own settings
(defun ax-redraw (/ e d)
  (setq e (entnext))
  (while e
    (setq d (entget e '("ACAD")))
    (if (member (cdr (assoc 0 d)) '("DIMENSION" "ARC_DIMENSION"))
      (progn (entmod (subst (cons 1 "?") (assoc 1 d) d)) (entmod (subst (assoc 1 d) (assoc 1 (entget e)) (entget e '("ACAD")))) (entupd e)))
    (setq e (entnext e))))
(defun ax-pt (p) (if p (strcat (ax-num (car p)) "," (ax-num (cadr p)) "," (ax-num (if (caddr p) (caddr p) 0.0))) ""))
(defun ax-dump (out / f e d ty)
  (setq f (open out "w") e (entnext))
  (while e
    (setq d (entget e) ty (cdr (assoc 0 d)))
    (write-line (strcat ty "\t" (cdr (assoc 5 d)) "\t" (if (= 1 (cdr (assoc 67 d))) "Paper" "Model") "\t" (cdr (assoc 8 d)) "\t"
      (ax-num (ax-try 'ax-len (list e))) "\t" (ax-num (ax-try 'ax-area (list e))) "\t"
      (if (member ty '("DIMENSION" "ARC_DIMENSION" "LARGE_RADIAL_DIMENSION")) (ax-num (cdr (assoc 42 d))) "") "\t"
      (if (member ty '("DIMENSION" "ARC_DIMENSION" "LARGE_RADIAL_DIMENSION")) (ax-text (cdr (assoc 2 d))) (if (member ty '("TEXT" "MTEXT")) (cdr (assoc 1 d)) "")) "\t"
      (ax-pt (cdr (assoc 10 d))) "\t" (if (member ty '("DIMENSION" "ARC_DIMENSION")) (ax-label (cdr (assoc 2 d))) "\t")) f)
    (setq e (entnext e)))
  (write-line (strcat "HEADER\tINSUNITS=" (itoa (getvar "INSUNITS")) "\tMEASUREMENT=" (itoa (getvar "MEASUREMENT")) "\tEXTMIN=" (ax-pt (getvar "EXTMIN")) "\tEXTMAX=" (ax-pt (getvar "EXTMAX"))) f)
  (close f) (princ))
