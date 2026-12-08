using GymBro.Api.Data;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace GymBro.Api.Data.Migrations
{
    /// <summary>Additive. How a live workout's set numbers are picked: pad or strips, null (the pad) until switched.</summary>
    [DbContext(typeof(AppDbContext))]
    [Migration("20261214090000_AddSetPicker")]
    public partial class AddSetPicker : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(name: "set_picker", table: "profiles", type: "character varying(8)", maxLength: 8, nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(name: "set_picker", table: "profiles");
        }
    }
}
