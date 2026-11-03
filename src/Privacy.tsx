const contact = "slou.studio1216@gmail.com";
const deletionMail = `mailto:${contact}?subject=${encodeURIComponent("Eliminar mi cuenta y datos de SLOU")}`;

export default function Privacy() {
  return (
    <main className="page">
      <article className="panel prose">
        <p className="tag">SLOU Studio · Actualizado el 3 de noviembre de 2026</p>
        <h1>Aviso de privacidad</h1>
        <p><strong>Montserratt Xiadani Garcia Alvarez</strong>, responsable de SLOU Studio y de la app SLOU, con domicilio en <strong>Av. Insurgentes Sur 1216-PH1, Tlacoquemecatl del Valle, Benito Juárez, 03200 Ciudad de México, CDMX</strong>, es responsable del tratamiento de tus datos personales.</p>
        <p>Para consultas de privacidad y soporte escribe a <a href={`mailto:${contact}`}>{contact}</a>. SLOU está dirigida exclusivamente a personas mayores de 18 años.</p>
        <h2>Qué datos usamos</h2>
        <p>Datos de cuenta y contacto: nombre, apellido, correo electrónico, teléfono e identificadores de tu cuenta. Si entras con Google, recibimos el identificador, correo verificado y los datos de perfil que Google proporciona, como nombre y fotografía. No recibimos tu contraseña de Google. Si eliges correo y contraseña, conservamos una derivación criptográfica de tu contraseña, nunca el texto original.</p>
        <p>Datos del servicio: reservas, asistencia a clases de Pilates, paquetes, compras, saldo de clases, aceptación del aviso y de las condiciones de reserva. Según las funciones que uses, también podemos guardar fotografía, cumpleaños, preferencias, comentarios, reacciones y reportes de Comunidad.</p>
        <p>Datos técnicos: sesión, identificadores de dispositivo o instalación para acceso y notificaciones, y registros técnicos de solicitudes para operar y proteger el servicio. La autenticación con huella o rostro se realiza en tu dispositivo; SLOU no recibe tu huella ni tu rostro biométrico.</p>
        <h2>Para qué usamos los datos</h2>
        <p>Para identificarte, permitir tu acceso y recuperación de cuenta, gestionar reservas, check-in, paquetes y compras, mostrar tu historial y actividad, atender solicitudes y mantener la seguridad y moderación de Comunidad.</p>
        <p>Si activas las notificaciones, usamos el identificador de instalación para enviarte recordatorios de tus clases. Puedes desactivarlas en Cuenta o en los ajustes de Android. La app Android no solicita tu ubicación para estos recordatorios.</p>
        <p>Solo si aceptas recibir promociones usamos tus datos de contacto para enviarlas. Puedes retirar esa autorización escribiendo al correo de privacidad, sin perder por ello el acceso a las funciones necesarias del servicio.</p>
        <h2>Comunidad y proveedores</h2>
        <p>Los comentarios, reacciones y datos de perfil asociados a tus participaciones pueden ser visibles para otras personas con acceso a Comunidad. Evita publicar información privada de otras personas. Puedes usar las opciones de reporte y bloqueo disponibles.</p>
        <p>Usamos Cloudflare para alojar la aplicación, guardar datos y enviar códigos de acceso por correo; Google para el ingreso con Google y Firebase Cloud Messaging para entregar notificaciones Android. Estos proveedores procesan los datos necesarios para prestar esas funciones y pueden operar infraestructura fuera de México. No vendemos tus datos ni incluimos redes de publicidad en la app.</p>
        <p>Cuando la compra en línea esté habilitada y elijas usarla, Stripe procesa el pago en su propia página. Los datos completos de la tarjeta se entregan directamente a Stripe; SLOU guarda la información de la compra y las referencias necesarias para conciliarla.</p>
        <h2>Conservación y seguridad</h2>
        <p>Conservamos los datos mientras sean necesarios para prestar los servicios que utilizas, atender solicitudes y cumplir obligaciones aplicables. Al tramitar una baja, se revisan los datos asociados a la cuenta; los registros que deban conservarse por obligaciones legales, contables o para resolver controversias se limitan a esa finalidad. Te informaremos de las categorías retenidas y del motivo al atender tu solicitud.</p>
        <p>La comunicación con el servidor usa HTTPS. Aplicamos controles de sesión y permisos según el rol. Las contraseñas y los códigos de acceso no deben compartirse con otras personas.</p>
        <h2 id="eliminar-cuenta">Eliminar tu cuenta y tus datos de SLOU</h2>
        <p>Puedes solicitar la eliminación de tu cuenta y de los datos personales asociados, aunque ya no tengas instalada la app. En Android encontrarás este mismo enlace en Cuenta → Solicitar eliminación de cuenta.</p>
        <p><a href={deletionMail}>Solicitar eliminación por correo</a> a <a href={`mailto:${contact}`}>{contact}</a>, con el asunto <strong>Eliminar mi cuenta y datos de SLOU</strong>. Indica el correo con el que te registraste. No envíes contraseñas, códigos de acceso ni documentos de identidad en el primer mensaje.</p>
        <p>Verificaremos tu relación con la cuenta antes de efectuar la baja y te comunicaremos el resultado. La solicitud comprende el perfil y los datos asociados, como contenido de Comunidad e identificadores de notificaciones; cualquier conservación necesaria se explica en el apartado anterior. También puedes solicitar la eliminación de datos opcionales, como tu foto o tus comentarios, sin pedir la baja de la cuenta. Enviar el correo inicia una solicitud: no produce un borrado inmediato.</p>
        <h2>Acceso, rectificación, cancelación y oposición</h2>
        <p>También puedes pedir acceso a tus datos, corregirlos, oponerte a su uso, limitarlo o revocar tu consentimiento escribiendo al mismo correo. Describe tu solicitud e indica el correo de tu cuenta; te informaremos cómo verificar la identidad y continuar el trámite.</p>
        <h2>Cambios a este aviso</h2>
        <p>Publicaremos las actualizaciones en esta página e indicaremos su fecha. Si un cambio requiere un nuevo consentimiento, se solicitará antes de ese uso.</p>
        <p><a href="/sitio">Volver a SLOU</a></p>
      </article>
    </main>
  );
}
