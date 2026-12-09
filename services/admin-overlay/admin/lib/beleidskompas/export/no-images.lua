-- An image in the text becomes its description: the complete document holds
-- text only, so pandoc and typst open no file the text points to.
function Image(el)
  return el.caption
end
