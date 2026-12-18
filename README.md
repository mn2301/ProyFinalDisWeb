# LEER ANTES DE CORRER EL SITIO
### Configuración Inicial para Crear la Base de Datos de PostgreSQL

Crear Usuario para Manejar Base de Datos:
```sql
CREATE ROLE pguser WITH LOGIN CREATEDB PASSWORD 'elephantguy000.';
CREATE DATABASE asociacion OWNER pguser
````

Crear Base de Datos
```bash
createdb asociacion
# Correr comando en la carpeta raiz del repositorio
psql -d asociacion -f db/schema.sql
```
