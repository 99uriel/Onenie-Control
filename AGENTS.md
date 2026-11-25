# Onenie Control

- Android con Expo, React Native, TypeScript, Expo Router y SQLite. Mantener el funcionamiento offline. OneDrive queda pausado hasta autorización.
- Rutas en src/app/, módulos en src/features/, componentes en src/components/ y estilos en src/theme/. Mantener los componentes auxiliares fuera del árbol de rutas.
- Presupuesto adicional máximo $0 MXN. Usar compilaciones locales y muestras sintéticas. Excluir de Git datos fiscales reales, .env.local, tokens, APK y bases de datos locales.
- Trabajar un pendiente por vez. Consultar PENDIENTES.md para retomar; actualizarlo cuando cambie el siguiente paso o su criterio de cierre.
- Usar npm start para Metro y npm run android para compilar e instalar con autorización. Consultar la documentación de la versión de Expo indicada en package.json al cambiar APIs. Comprobar compatibilidad antes de añadir paquetes.
- Validar cambios de código con npm run lint, npm run typecheck y la prueba específica. Distinguir pruebas de escritorio, compilación y validación física. Probar migraciones en la variante sintética aislada.
