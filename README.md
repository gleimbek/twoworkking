# TwoWorkking

Aplicación web progresiva (PWA) para que dos personas compartan proyectos, suban archivos y colaboren en comentarios en tiempo real. Los dos participantes tienen los mismos permisos.

## Incluye

- Registro e inicio de sesión por correo y contraseña.
- Crear proyectos con instrucciones.
- Invitación privada por enlace/código (un uso, caduca en 7 días).
- Límite inicial de dos miembros por proyecto.
- Subida y descarga privada de archivos (límite configurado: 100 MB por archivo).
- Comentarios sincronizados en tiempo real.
- Diseño adaptable a celular, tablet y laptop.
- PWA instalable desde el navegador.
- Bilingüe: inglés (idioma por defecto) y español, con selector EN | ES. Manual en PDF en los dos idiomas (`public/manual-twoworkking-en.pdf` y `public/manual-twoworkking.pdf`).

## Requisitos

- Node.js 20 o superior.
- Cuenta/proyecto de Supabase.
- GitHub para guardar el código y GitHub Pages o Vercel/Netlify para publicar.

## 1. Configurar Supabase

1. Crea un proyecto en [Supabase](https://supabase.com).
2. Abre **SQL Editor** y ejecuta todo el archivo `supabase/schema.sql`.
3. En **Project Settings → API**, copia Project URL y la clave `anon`/`publishable`.
4. En Authentication → URL Configuration:
   - **Site URL:** `https://gleimbek.github.io/twoworkking/` (con `/twoworkking/` al final; sin esa ruta, el correo de confirmación lleva a una página 404 de GitHub).
   - **Redirect URLs:** añade `https://gleimbek.github.io/twoworkking/**` y `http://localhost:5173/**`. La app pide volver a la URL de la invitación después de confirmar el correo, y Supabase solo lo permite si la dirección está en esta lista.
   - Si ya tenías la base de datos creada antes de la función de proyectos terminados/eliminados, ejecuta una vez `supabase/migrations/002_estado_y_eliminar_proyectos.sql` después `supabase/migrations/003_checklist_instrucciones.sql` `supabase/migrations/004_borrar_archivos.sql` y `supabase/migrations/005_companero_automatico.sql` en el SQL Editor.
5. Para probar sin confirmar correo, puedes desactivar temporalmente la confirmación de email en Authentication → Providers → Email. Para producción, es recomendable mantenerla activada.

El esquema aplica Row Level Security (RLS), limita cada proyecto a dos participantes y mantiene el bucket de archivos privado. Revisa las políticas y límites de almacenamiento de tu proyecto antes de usar datos sensibles o publicar a escala.

## 2. Ejecutar localmente

```bash
npm install
cp .env.example .env
```

Edita `.env`:

```env
VITE_SUPABASE_URL=https://TU-PROYECTO.supabase.co
VITE_SUPABASE_ANON_KEY=TU_CLAVE_ANON_PUBLIC
```

Después:

```bash
npm run dev
```

Abre la dirección local que muestra Vite (normalmente `http://localhost:5173`).

## 3. Publicar usando GitHub

1. Crea un repositorio nuevo llamado `twoworkking` en GitHub.
2. Sube todos los archivos de esta carpeta a la raíz del repositorio.
3. En el repositorio, abre **Settings → Secrets and variables → Actions** y crea:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
4. En **Settings → Pages**, selecciona **GitHub Actions** como fuente.
5. Añade el workflow `.github/workflows/deploy.yml` incluido en este repositorio (ya está listo).
6. Cada push a `main` ejecutará el build y publicará la aplicación.

**Nota:** GitHub Pages publica sitios estáticos. La autenticación, base de datos, almacenamiento y tiempo real los proporciona Supabase. El sitio debe publicarse por HTTPS para instalarse como PWA. El proyecto detecta automáticamente el nombre del repositorio en GitHub Actions y configura la ruta base para GitHub Pages.

## 4. Instalar en celular, tablet y laptop

- **Android / Chrome:** abre la URL HTTPS publicada, menú ⋮ → Instalar aplicación o Añadir a pantalla de inicio.
- **iPhone / iPad:** abre la URL en Safari → Compartir → Añadir a pantalla de inicio.
- **Laptop:** en Chrome o Edge, usa el icono de instalación de la barra de direcciones o el menú del navegador.

La disponibilidad exacta de la opción de instalación depende del navegador y del sistema operativo. La PWA requiere conexión a Internet para sincronizar proyectos y archivos; el service worker conserva el shell básico para facilitar la carga, pero no ofrece edición offline.

## Alcance de esta primera versión

Esta entrega es una base funcional inicial: proyectos, instrucciones, archivos y comentarios en tiempo real. La vista previa/edición dentro de la aplicación depende del tipo de archivo y todavía no incluye anotación sobre PDF/imagen, comentarios anclados a fotogramas de video, edición de documentos, evaluación automática por IA ni un historial completo de versiones de archivos. Los archivos se pueden descargar y revisar con la aplicación correspondiente.

Antes de producción, añade pruebas, límites de uso, monitorización, políticas de retención y revisión de seguridad. No incluyas nunca la clave `service_role` en el frontend ni en GitHub.
